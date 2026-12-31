import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createDefaultMaterial,
  type FillPolygonData,
  type StrokeData,
  type Vec3,
} from '../../../src/engine/core/types';
import { buildFillGeometry } from '../../../src/engine/fills/FillGeometryBuilder';
import {
  extractCandidatePlanesFromStrokes,
  fitPlaneFromStroke,
  isEquivalentFillRegion,
  isStrokeCoplanarWithPlane,
  projectStrokesToPlanar2D,
  solvePlanarRegionFill,
  type PlanarStroke2D,
} from '../../../src/engine/fills/RegionFillSolver';
import { generateShapeStrokePoints } from '../../../src/engine/tools/DrawShapeMath';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { EventBus } from '../../../src/engine/core/EventBus';
import { GuratEngine, type GuratEngineEvents } from '../../../src/engine/core/GuratEngine';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { ToolController } from '../../../src/engine/tools/ToolController';
import { TimelineManager } from '../../../src/engine/animation/TimelineManager';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import { StrokeStabilizer } from '../../../src/engine/input/StrokeStabilizer';

function makeLine2D(
  id: string,
  a: [number, number],
  b: [number, number],
  strokeWidth = 0.04,
): PlanarStroke2D {
  // Mimic 17-sample Line stroke from DrawShapeMath
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return { id, points: pts, strokeWidth };
}

function makeCircle2D(
  id: string,
  cx: number,
  cy: number,
  r: number,
  segments = 32,
  strokeWidth = 0.04,
): PlanarStroke2D {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    pts.push([cx + Math.cos(theta) * r, cy + Math.sin(theta) * r]);
  }
  pts.push([pts[0][0], pts[0][1]]);
  return { id, points: pts, strokeWidth };
}

function makeWorldStroke(
  id: string,
  kind: 'line' | 'circle',
  start: Vec3,
  end: Vec3,
  normal: Vec3,
  guideId: string | null = null,
  size = 0.04,
): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId,
    brushId: 'technical-pen',
    size,
    material: createDefaultMaterial(),
    points: generateShapeStrokePoints(kind, start, end, normal),
  };
}

/**
 * Lightweight headless GuratEngine harness (no WebGL context required)
 * exercising the real beginFillDraw / moveFillDraw / endFillDraw / performBucketFill flow.
 */
function createHeadlessFillEngine() {
  const engine = Object.create(GuratEngine.prototype) as GuratEngine & Record<string, unknown>;
  const events = new EventBus<GuratEngineEvents>();
  const history = new CommandHistory();
  const stage = new StageManager();
  const canvases = new CanvasPlaneManager();
  const guides = new GuideManager();
  const cameraRig = new CameraRig(16 / 9);
  const timeline = new TimelineManager();
  const textures = new BrushTextureFactory();
  const materialFactory = new StrokeMaterialFactory(textures);
  const stabilizer = new StrokeStabilizer();

  const strokes = new Map<string, StrokeData>();
  const strokeMeshes = new Map<string, THREE.Mesh>();
  const fills = new Map<string, FillPolygonData>();
  const fillMeshes = new Map<string, THREE.Mesh>();
  const strokesRoot = new THREE.Group();
  const fillsRoot = new THREE.Group();

  const toasts: string[] = [];
  events.on('toast', ({ message }) => toasts.push(message));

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
    addFill: (f) => {
      (engine as unknown as { addFillInternal(fill: FillPolygonData): void }).addFillInternal(f);
    },
    removeFill: (id) => {
      (engine as unknown as { removeFillInternal(fillId: string): void }).removeFillInternal(id);
    },
    replaceFill: (f) => {
      (engine as unknown as { replaceFillInternal(fill: FillPolygonData): void }).replaceFillInternal(f);
    },
  });

  Object.assign(engine, {
    disposed: false,
    events,
    history,
    stage,
    canvases,
    guides,
    cameraRig,
    timeline,
    textures,
    materialFactory,
    stabilizer,
    tools,
    strokes,
    strokeMeshes,
    fills,
    fillMeshes,
    strokesRoot,
    fillsRoot,
    outlineMeshes: new Map(),
    fillPreviewMesh: new THREE.Mesh(),
    fillCloseLine: new THREE.Line(),
    fillCloseLineGeo: new THREE.BufferGeometry(),
    fillStartSurface: null,
    fillWorldPoints: [],
    fillStartClient: null,
    fillIsDragging: false,
    fillStartRay: null,
    brushId: 'technical-pen',
    brushSize: 0.04,
    brushOpacity: 1,
    material: { ...createDefaultMaterial(), color: '#ef4444' },
    fillIdSeq: 1,
    strokeIdSeq: 1,
    selectedGuideId: null,
    selectedCanvasId: null,
    selectedLightId: null,
    editingCurveStrokeId: null,
    viewportWidth: 800,
    viewportHeight: 600,
    renderer: {
      domElement: {
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 800,
          height: 600,
          right: 800,
          bottom: 600,
        }),
      },
    },
    emitSnapshot: () => {},
    updateSelectionOverlay: () => {},
    hideFillPreview: () => {},
    updateFillPreview: () => {},
    bookmarks: { isFlying: () => false, interrupt: () => {} },
  });

  // Position camera straight in front of +Z looking at origin
  cameraRig.setState({
    target: [0, 0, 0],
    azimuth: 0,
    polar: Math.PI / 2,
    distance: 6,
    fov: 45,
  });

  const projectWorldToClient = (worldPt: Vec3): [number, number] => {
    const v = new THREE.Vector3(...worldPt).project(cameraRig.camera);
    return [((v.x + 1) * 0.5) * 800, ((1 - v.y) * 0.5) * 600];
  };

  return {
    engine,
    strokes,
    fills,
    fillMeshes,
    guides,
    stage,
    history,
    toasts,
    projectWorldToClient,
    addStroke: (s: StrokeData) => {
      strokes.set(s.id, s);
      // Create a simple pickable ribbon strip mesh for direct stroke hit testing
      const pts = s.points.map((p) => new THREE.Vector3(...p.position));
      const curve = new THREE.CatmullRomCurve3(pts);
      const geo = new THREE.TubeGeometry(curve, Math.max(8, pts.length), Math.max(0.02, s.size * 0.6), 6, false);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
      mesh.userData.strokeId = s.id;
      mesh.visible = true;
      strokesRoot.add(mesh);
      strokeMeshes.set(s.id, mesh);
    },
    dispose: () => {
      for (const m of strokeMeshes.values()) m.geometry.dispose();
      for (const m of fillMeshes.values()) m.geometry.dispose();
      guides.dispose();
      materialFactory.dispose();
      textures.dispose();
    },
  };
}

describe('RegionFillSolver (3D Paint Bucket)', () => {
  it('fills a simple closed Circle when clicking inside OR directly on the outline', () => {
    const circle = makeCircle2D('circle-1', 0, 0, 1.0);

    const interior = solvePlanarRegionFill([circle], [0.1, -0.15]);
    expect(interior.ok).toBe(true);
    if (interior.ok) {
      expect(interior.area).toBeGreaterThan(2.9);
      expect(interior.area).toBeLessThan(3.2);
      expect(interior.holes).toHaveLength(0);
    }

    // Clicking directly on the Circle perimeter (1, 0) with boundary probe
    const onLine = solvePlanarRegionFill([circle], [1.0, 0.0], { allowBoundaryProbe: true });
    expect(onLine.ok).toBe(true);
    if (onLine.ok) {
      expect(onLine.area).toBeGreaterThan(2.9);
    }
  });

  it('fills a multi-stroke rectangular wall (4 Line strokes) including small corner gaps and overshoots', () => {
    // 4 separate lines with tiny human corner gaps (~0.04) and slight overshoots
    const wall: PlanarStroke2D[] = [
      makeLine2D('bottom', [-1.05, -1.0], [1.06, -1.0]), // slight overshoots
      makeLine2D('right', [1.0, -0.96], [1.0, 1.02]),     // small 0.04 gap at bottom-right
      makeLine2D('top', [0.97, 1.0], [-1.0, 1.0]),        // small 0.03 gap at top-right
      makeLine2D('left', [-1.0, 0.96], [-1.0, -1.04]),    // small 0.04 gap at top-left
    ];

    const solved = solvePlanarRegionFill(wall, [0, 0]);
    expect(solved.ok).toBe(true);
    if (solved.ok) {
      expect(solved.area).toBeCloseTo(4.0, 1);
      expect(solved.holes).toHaveLength(0);
    }
  });

  it('preserves attached doors, floating multi-pane windows (as holes), and open detail strokes', () => {
    // Outer wall: 4x4 square [-2, 2] x [-2, 2] (area = 16)
    const wall: PlanarStroke2D[] = [
      makeLine2D('w-bottom', [-2, -2], [2, -2]),
      makeLine2D('w-right', [2, -2], [2, 2]),
      makeLine2D('w-top', [2, 2], [-2, 2]),
      makeLine2D('w-left', [-2, 2], [-2, -2]),
      // Door attached to bottom wall: [-1.4, -0.4] x [-2, 0] (area = 1 * 2 = 2)
      makeLine2D('d-left', [-1.4, -2], [-1.4, 0]),
      makeLine2D('d-top', [-1.4, 0], [-0.4, 0]),
      makeLine2D('d-right', [-0.4, 0], [-0.4, -2]),
      // Floating 4-pane window inside wall: [0.3, 1.5] x [0.2, 1.4] (area = 1.2 * 1.2 = 1.44)
      makeLine2D('win-b', [0.3, 0.2], [1.5, 0.2]),
      makeLine2D('win-r', [1.5, 0.2], [1.5, 1.4]),
      makeLine2D('win-t', [1.5, 1.4], [0.3, 1.4]),
      makeLine2D('win-l', [0.3, 1.4], [0.3, 0.2]),
      // Window mullions (+ cross dividing into 4 panes)
      makeLine2D('win-mv', [0.9, 0.2], [0.9, 1.4]),
      makeLine2D('win-mh', [0.3, 0.8], [1.5, 0.8]),
      // Open decorative line inside wall (must NOT break wall fill!)
      makeLine2D('detail-crack', [-1.7, 1.2], [-0.8, 1.5]),
    ];

    // 1. Click inside the wall (outside door & window)
    const wallFill = solvePlanarRegionFill(wall, [-1.0, 1.0]);
    expect(wallFill.ok).toBe(true);
    if (wallFill.ok) {
      // Wall outer minus door = 16 - 2 = 14, and floating 4-pane window is 1 clean hole!
      expect(wallFill.area).toBeCloseTo(14.0, 1);
      expect(wallFill.holes).toHaveLength(1);

      // Verify FillGeometryBuilder triangulates the wall + window hole cleanly
      const geo = buildFillGeometry({
        id: 'fill-wall',
        groupId: 'group-1',
        guideId: null,
        canvasId: null,
        canvasLayerId: null,
        planeOrigin: [0, 0, 1],
        planeNormal: [0, 0, 1],
        planeTangent: [1, 0, 0],
        contour: wallFill.contour,
        holes: wallFill.holes,
        material: createDefaultMaterial(),
      });
      expect(geo.getIndex()!.count).toBeGreaterThan(0);
      geo.dispose();
    }

    // 2. Click inside the Door -> fills ONLY the Door (area = 2, no holes)
    const doorFill = solvePlanarRegionFill(wall, [-0.9, -1.0]);
    expect(doorFill.ok).toBe(true);
    if (doorFill.ok) {
      expect(doorFill.area).toBeCloseTo(2.0, 1);
      expect(doorFill.holes).toHaveLength(0);
    }

    // 3. Click inside top-left pane of the 4-pane Window -> fills ONLY that pane (area = 0.6 * 0.6 = 0.36)
    const paneFill = solvePlanarRegionFill(wall, [0.6, 1.1]);
    expect(paneFill.ok).toBe(true);
    if (paneFill.ok) {
      expect(paneFill.area).toBeCloseTo(0.36, 2);
      expect(paneFill.holes).toHaveLength(0);
    }
  });

  it('reports clear open-region and outside-closed failure reasons without false closing', () => {
    // 3-sided open U-shape (large gap of 2.0 at top)
    const openU: PlanarStroke2D[] = [
      makeLine2D('l', [-1, 1], [-1, -1]),
      makeLine2D('b', [-1, -1], [1, -1]),
      makeLine2D('r', [1, -1], [1, 1]),
    ];
    const openResult = solvePlanarRegionFill(openU, [0, 0]);
    expect(openResult.ok).toBe(false);
    if (!openResult.ok) {
      expect(openResult.reason).toBe('open-region');
    }

    // Closed circle, clicked outside
    const circle = makeCircle2D('c', 0, 0, 0.8);
    const outsideResult = solvePlanarRegionFill([circle], [2.5, 2.5]);
    expect(outsideResult.ok).toBe(false);
    if (!outsideResult.ok) {
      expect(outsideResult.reason).toBe('outside-closed');
    }
  });

  it('isolates coplanar Cube front-face strokes from back/side faces while sharing corner edges', () => {
    const frontZ = 1.0;
    const frontBottom = makeWorldStroke('f-b', 'line', [-1, -1, frontZ], [1, -1, frontZ], [0, 0, 1], 'cube-1');
    const sharedCorner = makeWorldStroke('corner', 'line', [1, -1, frontZ], [1, 1, frontZ], [0, 0, 1], 'cube-1');
    const backWall = makeWorldStroke('back', 'line', [-1, -1, -1], [1, -1, -1], [0, 0, -1], 'cube-1');
    const sideDepth = makeWorldStroke('side', 'line', [1, -1, frontZ], [1, -1, -1], [1, 0, 0], 'cube-1');

    expect(isStrokeCoplanarWithPlane(frontBottom, [0, 0, 1], [0, 0, 1], 0.1)).toBe(true);
    expect(isStrokeCoplanarWithPlane(sharedCorner, [0, 0, 1], [0, 0, 1], 0.1)).toBe(true);
    expect(isStrokeCoplanarWithPlane(sharedCorner, [1, 0, 0], [1, 0, 0], 0.1)).toBe(true);
    expect(isStrokeCoplanarWithPlane(backWall, [0, 0, 1], [0, 0, 1], 0.1)).toBe(false);
    expect(isStrokeCoplanarWithPlane(sideDepth, [0, 0, 1], [0, 0, 1], 0.1)).toBe(false);

    const circle = makeWorldStroke('c', 'circle', [-0.8, 0, 0.5], [0.8, 0, 0.5], [0, 0, 1]);
    const fitted = fitPlaneFromStroke(circle);
    expect(fitted).not.toBeNull();
    expect(Math.abs(fitted!.normal[2])).toBeGreaterThan(0.99);

    const planes = extractCandidatePlanesFromStrokes([frontBottom, sharedCorner, circle]);
    expect(planes.length).toBeGreaterThan(0);

    const projected = projectStrokesToPlanar2D([frontBottom, sharedCorner, backWall], [0, 0, 1], [0, 0, 1], [1, 0, 0], 0.1);
    expect(projected.map((p) => p.id)).toEqual(['f-b', 'corner']);
  });
});

describe('GuratEngine single-click 3D Fill integration (reproducing user reports)', () => {
  it('fills a wall drawn with Line strokes on a Cube guide + Guide Lock, preserves door/window, supports recolor & undo', () => {
    const h = createHeadlessFillEngine();
    try {
      const cube = h.guides.createPrimitiveGuide('cube', [0, 0, 0]);
      h.guides.setActiveGuide(cube.id);
      h.guides.setGuideLock(true);

      // Cube primitive default size is 2x2x2 (front face at z = +1.0)
      const z = 1.0;
      h.addStroke(makeWorldStroke('w1', 'line', [-0.9, -0.9, z], [0.9, -0.9, z], [0, 0, 1], cube.id));
      h.addStroke(makeWorldStroke('w2', 'line', [0.9, -0.9, z], [0.9, 0.9, z], [0, 0, 1], cube.id));
      h.addStroke(makeWorldStroke('w3', 'line', [0.9, 0.9, z], [-0.9, 0.9, z], [0, 0, 1], cube.id));
      h.addStroke(makeWorldStroke('w4', 'line', [-0.9, 0.9, z], [-0.9, -0.9, z], [0, 0, 1], cube.id));
      // Floating window inside the Cube front wall
      h.addStroke(makeWorldStroke('win1', 'line', [0.1, 0.1, z], [0.6, 0.1, z], [0, 0, 1], cube.id));
      h.addStroke(makeWorldStroke('win2', 'line', [0.6, 0.1, z], [0.6, 0.6, z], [0, 0, 1], cube.id));
      h.addStroke(makeWorldStroke('win3', 'line', [0.6, 0.6, z], [0.1, 0.6, z], [0, 0, 1], cube.id));
      h.addStroke(makeWorldStroke('win4', 'line', [0.1, 0.6, z], [0.1, 0.1, z], [0, 0, 1], cube.id));

      // Single-click inside the wall (left side, outside window)
      const [cx, cy] = h.projectWorldToClient([-0.4, 0.0, z]);
      const ok = h.engine.fillRegionAtClientPoint(cx, cy);
      expect(ok).toBe(true);
      expect(h.fills.size).toBe(1);

      const createdFill = Array.from(h.fills.values())[0];
      expect(createdFill.guideId).toBe(cube.id);
      expect(createdFill.material.color).toBe('#ef4444');
      expect(createdFill.holes?.length).toBe(1);

      // Verify fill mesh renders behind strokes (renderOrder = -1) with polygonOffset
      const mesh = h.fillMeshes.get(createdFill.id)!;
      expect(mesh.renderOrder).toBe(-1);
      expect((mesh.material as THREE.Material).polygonOffset).toBe(true);

      // Clicking again with a new color recolors the existing wall instead of duplicating
      (h.engine as unknown as { material: { color: string } }).material = {
        ...createDefaultMaterial(),
        color: '#2563eb',
      };
      const recolored = h.engine.fillRegionAtClientPoint(cx, cy);
      expect(recolored).toBe(true);
      expect(h.fills.size).toBe(1);
      expect(h.fills.get(createdFill.id)?.material.color).toBe('#2563eb');

      // Undo reverts recolor, second undo removes fill
      h.history.undo();
      expect(h.fills.get(createdFill.id)?.material.color).toBe('#ef4444');
      h.history.undo();
      expect(h.fills.size).toBe(0);

      // Clicking completely off the Cube while Guide Lock is ON gives clear feedback
      const missed = h.engine.fillRegionAtClientPoint(10, 10);
      expect(missed).toBe(false);
      expect(h.toasts[h.toasts.length - 1]).toContain('Guide Lock');
    } finally {
      h.dispose();
    }
  });

  it('fills a simple Circle with NO guide on both interior click and outline click, and shows clear UX on open outlines', () => {
    const h = createHeadlessFillEngine();
    try {
      const circle = makeWorldStroke('circle-1', 'circle', [-0.8, 0, 0], [0.8, 0, 0], [0, 0, 1], null);
      h.addStroke(circle);

      // 1. Click inside the Circle
      const [ix, iy] = h.projectWorldToClient([0.05, 0.05, 0]);
      expect(h.engine.fillRegionAtClientPoint(ix, iy)).toBe(true);
      expect(h.fills.size).toBe(1);

      // Undo so we can test clicking directly on the Circle outline
      h.history.undo();
      expect(h.fills.size).toBe(0);

      // 2. Click directly on the Circle's line at (0.8, 0, 0)
      const [bx, by] = h.projectWorldToClient([0.8, 0, 0]);
      expect(h.engine.fillRegionAtClientPoint(bx, by)).toBe(true);
      expect(h.fills.size).toBe(1);

      // 3. Test open outline (3 lines, missing top) gives clear UX toast and does NOT create fill
      h.history.undo();
      h.strokes.clear();
      h.addStroke(makeWorldStroke('o1', 'line', [-1, 1, 0], [-1, -1, 0], [0, 0, 1], null));
      h.addStroke(makeWorldStroke('o2', 'line', [-1, -1, 0], [1, -1, 0], [0, 0, 1], null));
      h.addStroke(makeWorldStroke('o3', 'line', [1, -1, 0], [1, 1, 0], [0, 0, 1], null));

      const [ox, oy] = h.projectWorldToClient([0, 0, 0]);
      expect(h.engine.fillRegionAtClientPoint(ox, oy)).toBe(false);
      expect(h.fills.size).toBe(0);
      expect(h.toasts[h.toasts.length - 1]).toContain('not closed');

      // Verify isEquivalentFillRegion sanity check
      const f: FillPolygonData = {
        id: 'eq-1',
        groupId: 'group-1',
        guideId: null,
        canvasId: null,
        canvasLayerId: null,
        planeOrigin: [0, 0, 0],
        planeNormal: [0, 0, 1],
        planeTangent: [1, 0, 0],
        contour: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
        material: createDefaultMaterial(),
      };
      expect(
        isEquivalentFillRegion(f, [0, 0, 0], [0, 0, 1], [1, 0, 0], f.contour, 0, 4, [0, 0]),
      ).toBe(true);
    } finally {
      h.dispose();
    }
  });

  it('distinguishes single-click bucket fill from drag-lasso fill via handleDrawStart/Move/End', () => {
    const h = createHeadlessFillEngine();
    try {
      const circle = makeWorldStroke('circle-click', 'circle', [-0.8, 0, 0], [0.8, 0, 0], [0, 0, 1], null);
      h.addStroke(circle);

      const internals = h.engine as unknown as {
        tools: ToolController;
        handleDrawStart(s: { clientX: number; clientY: number; pressure: number; tiltX: number; tiltY: number; timestamp: number }): void;
        handleDrawMove(s: { clientX: number; clientY: number; pressure: number; tiltX: number; tiltY: number; timestamp: number }): void;
        handleDrawEnd(s: { clientX: number; clientY: number; pressure: number; tiltX: number; tiltY: number; timestamp: number }): void;
      };
      internals.tools.setTool('fill');

      // 1. Short click with 2px hand jitter (< 6px threshold) -> executes bucket fill!
      const [ix, iy] = h.projectWorldToClient([0, 0, 0]);
      internals.handleDrawStart({ clientX: ix, clientY: iy, pressure: 1, tiltX: 0, tiltY: 0, timestamp: 10 });
      internals.handleDrawMove({ clientX: ix + 2, clientY: iy + 1, pressure: 1, tiltX: 0, tiltY: 0, timestamp: 20 });
      internals.handleDrawEnd({ clientX: ix + 2, clientY: iy + 1, pressure: 1, tiltX: 0, tiltY: 0, timestamp: 30 });
      expect(h.fills.size).toBe(1);

      // 2. Dragging a triangle loop (>= 6px) still works as freehand lasso fill!
      h.history.undo();
      expect(h.fills.size).toBe(0);
      internals.handleDrawStart({ clientX: 200, clientY: 200, pressure: 1, tiltX: 0, tiltY: 0, timestamp: 100 });
      internals.handleDrawMove({ clientX: 320, clientY: 200, pressure: 1, tiltX: 0, tiltY: 0, timestamp: 120 });
      internals.handleDrawMove({ clientX: 260, clientY: 320, pressure: 1, tiltX: 0, tiltY: 0, timestamp: 140 });
      internals.handleDrawEnd({ clientX: 260, clientY: 320, pressure: 1, tiltX: 0, tiltY: 0, timestamp: 160 });
      expect(h.fills.size).toBe(1);
    } finally {
      h.dispose();
    }
  });
});
