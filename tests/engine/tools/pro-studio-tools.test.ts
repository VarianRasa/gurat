import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import {
  createDefaultEngineSnapshot,
  GuratEngine,
} from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  createDefaultRadialSymmetry,
  type FillPolygonData,
  type GroupData,
  type RadialSymmetryConfig,
  type StrokeData,
  type StrokePoint,
  type Vec3,
} from '../../../src/engine/core/types';
import { exportSceneToOBJ } from '../../../src/engine/export/ObjExporter';
import {
  recordCanvasVideo,
  type VideoExportDriver,
  type VideoExportMode,
} from '../../../src/engine/export/VideoExporter';
import { buildFillGeometry } from '../../../src/engine/fills/FillGeometryBuilder';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import {
  deformStrokeAroundHandle,
  sampleCurveControlHandles,
  scaleStrokeThickness,
  simplifyStrokePoints,
  smoothStrokePoints,
} from '../../../src/engine/tools/CurveEditMath';
import { createRadialSymmetryStrokes } from '../../../src/engine/tools/MirrorMath';
import {
  ToolController,
  type ToolControllerHost,
} from '../../../src/engine/tools/ToolController';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';

function makePoint(pos: Vec3, normal: Vec3 = [0, 1, 0], pressure = 0.8, t = 0): StrokePoint {
  return {
    position: [pos[0], pos[1], pos[2]],
    normal: [normal[0], normal[1], normal[2]],
    pressure,
    tilt: [0, 0],
    t,
  };
}

function makeStroke(
  id: string,
  points: Vec3[],
  overrides?: Partial<Omit<StrokeData, 'id' | 'points'>> & { normal?: Vec3 },
): StrokeData {
  const normal = overrides?.normal ?? [1, 0, 0];
  return {
    id,
    groupId: overrides?.groupId ?? 'group-1',
    guideId: overrides?.guideId ?? null,
    ...(overrides?.canvasId !== undefined ? { canvasId: overrides.canvasId } : {}),
    ...(overrides?.canvasLayerId !== undefined ? { canvasLayerId: overrides.canvasLayerId } : {}),
    brushId: overrides?.brushId ?? 'technical-pen',
    size: overrides?.size ?? 0.08,
    material: overrides?.material ? { ...overrides.material } : createDefaultMaterial(),
    points: points.map((p, i) =>
      makePoint(p, normal, 0.8, points.length <= 1 ? 0 : i / (points.length - 1)),
    ),
  };
}

function createToolHarness() {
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

  return {
    tools: new ToolController(host),
    history,
    stage,
    guides,
    canvases,
    strokes,
    fills,
  };
}

function installMockMediaRecorder() {
  class MockMediaRecorder {
    static isTypeSupported = vi.fn(() => true);
    mimeType: string;
    state: 'inactive' | 'recording' = 'inactive';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    onstop: (() => void) | null = null;

    constructor(_stream: MediaStream, opts?: { mimeType?: string }) {
      this.mimeType = opts?.mimeType ?? 'video/webm';
    }

    start() {
      this.state = 'recording';
    }

    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType }) });
      this.onstop?.();
    }
  }
  vi.stubGlobal('MediaRecorder', MockMediaRecorder);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Radial Symmetry (MirrorMath & ToolController)', () => {
  it('generates 5 evenly spaced 60° rotated copies around Y preserving radius and rotating normals', () => {
    const stroke = makeStroke(
      's1',
      [
        [2, 0.5, 0],
        [2, 1.5, 0],
      ],
      { normal: [1, 0, 0] },
    );
    const config: RadialSymmetryConfig = {
      enabled: true,
      axis: 'y',
      count: 6,
      origin: [0, 0, 0],
    };

    const copies = createRadialSymmetryStrokes(stroke, config);
    expect(copies).toHaveLength(5);

    for (let k = 1; k <= 5; k++) {
      const copy = copies[k - 1];
      const angle = (2 * Math.PI * k) / 6;
      const expectedX = 2 * Math.cos(angle);
      const expectedZ = -2 * Math.sin(angle);
      expect(copy.points[0].position[0]).toBeCloseTo(expectedX, 5);
      expect(copy.points[0].position[1]).toBeCloseTo(0.5, 5);
      expect(copy.points[0].position[2]).toBeCloseTo(expectedZ, 5);
      expect(Math.hypot(copy.points[0].position[0], copy.points[0].position[2])).toBeCloseTo(2, 5);

      expect(copy.points[0].normal[0]).toBeCloseTo(Math.cos(angle), 5);
      expect(copy.points[0].normal[1]).toBeCloseTo(0, 5);
      expect(copy.points[0].normal[2]).toBeCloseTo(-Math.sin(angle), 5);
    }
  });

  it('skips canvas-owned strokes and disabled or <3 configurations cleanly', () => {
    const worldStroke = makeStroke('s1', [
      [1, 0, 0],
      [2, 0, 0],
    ]);
    expect(
      createRadialSymmetryStrokes(worldStroke, {
        enabled: false,
        axis: 'y',
        count: 6,
        origin: [0, 0, 0],
      }),
    ).toEqual([]);
    expect(
      createRadialSymmetryStrokes(worldStroke, {
        enabled: true,
        axis: 'y',
        count: 2,
        origin: [0, 0, 0],
      }),
    ).toEqual([]);

    const canvasStroke = makeStroke(
      's2',
      [
        [1, 0, 0],
        [2, 0, 0],
      ],
      { canvasId: 'canvas-1', canvasLayerId: 'layer-1' },
    );
    expect(
      createRadialSymmetryStrokes(canvasStroke, {
        enabled: true,
        axis: 'y',
        count: 6,
        origin: [0, 0, 0],
      }),
    ).toEqual([]);
  });

  it('commits radial symmetry strokes in one atomic undo command and combines cleanly with mirror', () => {
    const { tools, history, strokes } = createToolHarness();
    tools.setRadialSymmetry({ enabled: true, axis: 'y', count: 4, origin: [0, 0, 0] });

    const created = tools.commitDrawnStroke(
      makeStroke('p1', [
        [1, 0, 0],
        [1, 1, 0],
      ]),
    );
    expect(created).toHaveLength(4);
    expect(strokes.size).toBe(4);
    expect(history.undo()).toBe(true);
    expect(strokes.size).toBe(0);
    expect(history.redo()).toBe(true);
    expect(strokes.size).toBe(4);

    // Mirror across X + 4x radial around Y on a stroke lying ON the mirror plane (x=0):
    // must NOT duplicate the primary stroke!
    tools.setMirror({ enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] });
    const onPlaneCreated = tools.commitDrawnStroke(
      makeStroke('on-plane', [
        [0, 0, 2],
        [0, 1, 2],
      ]),
    );
    expect(onPlaneCreated).toHaveLength(4);
    expect(history.undo()).toBe(true);
    expect(strokes.size).toBe(4);
  });
});

describe('CurveEditMath', () => {
  it('smoothStrokePoints reduces jaggedness while preserving endpoints and Z when locked', () => {
    const pts: StrokePoint[] = [
      makePoint([0, 0, 0.25], [0, 0, 1], 1.5, 0),
      makePoint([1, 2, 0.25], [0, 0, 1], 0.01, 0.25),
      makePoint([2, -2, 0.25], [0, 0, 1], 0.5, 0.5),
      makePoint([3, 2, 0.25], [0, 0, 1], 0.8, 0.75),
      makePoint([4, 0, 0.25], [0, 0, 1], 0.9, 1),
    ];

    const smoothed = smoothStrokePoints(pts, 3, 0.6, true);
    expect(smoothed).toHaveLength(pts.length);
    expect(smoothed[0].position).toEqual(pts[0].position);
    expect(smoothed[smoothed.length - 1].position).toEqual(pts[pts.length - 1].position);
    expect(smoothed[0].pressure).toBe(1);
    expect(smoothed[1].pressure).toBeCloseTo(0.05, 5);
    for (const p of smoothed) {
      expect(p.position[2]).toBe(0.25);
    }

    const originalPeak = Math.max(...pts.map((p) => Math.abs(p.position[1])));
    const smoothedPeak = Math.max(...smoothed.map((p) => Math.abs(p.position[1])));
    expect(smoothedPeak).toBeLessThan(originalPeak);
  });

  it('simplifyStrokePoints drops redundant collinear points while keeping sharp corners and endpoints', () => {
    const pts: StrokePoint[] = [
      makePoint([0, 0, 0]),
      makePoint([1, 0.001, 0]),
      makePoint([2, -0.001, 0]),
      makePoint([3, 0, 0]),
      makePoint([3, 3, 0]), // sharp corner!
      makePoint([4, 3, 0.001]),
      makePoint([5, 3, 0]),
    ];

    const simplified = simplifyStrokePoints(pts, 0.05);
    expect(simplified.length).toBeLessThan(pts.length);
    expect(simplified.length).toBe(4);
    expect(simplified[0].position).toEqual([0, 0, 0]);
    expect(simplified[1].position).toEqual([3, 0, 0]);
    expect(simplified[2].position).toEqual([3, 3, 0]);
    expect(simplified[3].position).toEqual([5, 3, 0]);
  });

  it('scaleStrokeThickness clamps cleanly to [0.005, 2.0]', () => {
    const stroke = makeStroke('s1', [[0, 0, 0], [1, 0, 0]], { size: 0.1 });
    expect(scaleStrokeThickness(stroke, 100).size).toBe(2.0);
    expect(scaleStrokeThickness(stroke, 0.001).size).toBe(0.005);
    expect(scaleStrokeThickness(stroke, 2).size).toBeCloseTo(0.2, 6);
  });

  it('sampleCurveControlHandles caps evenly at 9 handles including endpoints', () => {
    const pts: StrokePoint[] = Array.from({ length: 25 }, (_, i) =>
      makePoint([i, 0, 0], [0, 1, 0], 0.8, i / 24),
    );
    const handles = sampleCurveControlHandles(pts, 9);
    expect(handles).toHaveLength(9);
    expect(handles[0].pointIndex).toBe(0);
    expect(handles[8].pointIndex).toBe(24);
    expect(handles[4].pointIndex).toBe(12);
  });

  it('deformStrokeAroundHandle peaks at handleIndex with smooth Gaussian falloff', () => {
    const pts: StrokePoint[] = Array.from({ length: 11 }, (_, i) =>
      makePoint([i, 0, 0], [0, 1, 0], 0.8, i / 10),
    );
    const deformed = deformStrokeAroundHandle(pts, 5, [0, 2, 0], 0.25);

    expect(deformed[5].position[1]).toBeCloseTo(2, 5);
    expect(deformed[4].position[1]).toBeGreaterThan(deformed[2].position[1]);
    expect(deformed[2].position[1]).toBeGreaterThan(deformed[0].position[1]);
    expect(deformed[6].position[1]).toBeCloseTo(deformed[4].position[1], 5);
  });

  it('ToolController executes smooth/simplify/thickness with atomic undo/redo', () => {
    const { tools, history, strokes } = createToolHarness();
    const jagged = makeStroke('jagged', [
      [0, 0, 0],
      [1, 1, 0],
      [2, 0.001, 0],
      [3, -1, 0],
      [4, 0, 0],
    ]);
    strokes.set(jagged.id, jagged);
    tools.setSelection([jagged.id]);

    expect(tools.smoothSelectedStrokes(0.6)).toBe(true);
    expect(Math.abs(strokes.get('jagged')!.points[1].position[1])).toBeLessThan(1);
    expect(history.undo()).toBe(true);
    expect(strokes.get('jagged')!.points[1].position[1]).toBe(1);

    expect(tools.adjustSelectedStrokeThickness(2.5)).toBe(true);
    expect(strokes.get('jagged')!.size).toBeCloseTo(0.2, 5);
    expect(history.undo()).toBe(true);
    expect(strokes.get('jagged')!.size).toBeCloseTo(0.08, 5);

    const collinear = makeStroke('col', [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
      [3, 0, 0],
    ]);
    strokes.set(collinear.id, collinear);
    tools.setSelection([collinear.id]);
    expect(tools.simplifySelectedStrokes(0.02)).toBe(true);
    expect(strokes.get('col')!.points).toHaveLength(2);
    expect(history.undo()).toBe(true);
    expect(strokes.get('col')!.points).toHaveLength(4);
  });
});

describe('CameraRig orthographic projection parity', () => {
  it('matches frustum half-height and orientation quaternion across Perspective <-> Orthographic toggle', () => {
    const rig = new CameraRig(16 / 9);
    rig.resize(1280, 720);
    const state = {
      target: [1, 2, -1] as Vec3,
      azimuth: 0.8,
      polar: 1.1,
      distance: 12,
      fov: 40,
    };
    rig.setState(state);

    const perspQuat = rig.getOrientationQuaternion();
    const expectedHalfHeight = state.distance * Math.tan(THREE.MathUtils.degToRad(state.fov * 0.5));
    const expectedHalfWidth = expectedHalfHeight * (16 / 9);

    expect(rig.getProjection()).toBe('perspective');
    expect(rig.camera).toBeInstanceOf(THREE.PerspectiveCamera);

    rig.setProjection('orthographic');
    expect(rig.getProjection()).toBe('orthographic');
    expect(rig.camera).toBeInstanceOf(THREE.OrthographicCamera);

    const ortho = rig.orthographicCamera;
    expect(ortho.top).toBeCloseTo(expectedHalfHeight, 4);
    expect(ortho.bottom).toBeCloseTo(-expectedHalfHeight, 4);
    expect(ortho.right).toBeCloseTo(expectedHalfWidth, 4);
    expect(ortho.left).toBeCloseTo(-expectedHalfWidth, 4);

    const orthoQuat = rig.getOrientationQuaternion();
    for (let i = 0; i < 4; i++) {
      expect(orthoQuat[i]).toBeCloseTo(perspQuat[i], 5);
    }

    const prevTop = ortho.top;
    rig.zoom(-300);
    for (let i = 0; i < 30; i++) {
      rig.update(0.05);
    }
    expect(rig.orthographicCamera.top).toBeLessThan(prevTop);

    expect(rig.toggleProjection()).toBe('perspective');
    expect(rig.camera).toBeInstanceOf(THREE.PerspectiveCamera);
  });
});

describe('exportSceneToOBJ', () => {
  it('produces valid OBJ geometry for visible strokes & fills and skips hidden groups', () => {
    const groups: GroupData[] = [
      {
        id: 'g-vis',
        name: 'Visible Layer',
        color: '#3b82f6',
        visible: true,
        locked: false,
        parentId: null,
        opacity: 1,
        isReference: false,
      },
      {
        id: 'g-hid',
        name: 'Hidden Layer',
        color: '#ef4444',
        visible: false,
        locked: false,
        parentId: null,
        opacity: 1,
        isReference: false,
      },
    ];

    const s1 = makeStroke('s1', [[0, 0, 0], [1, 0, 0]], { groupId: 'g-vis' });
    const s2 = makeStroke('s2', [[0, 0, 0], [1, 0, 0]], { groupId: 'g-hid' });
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const mesh1 = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial());
    mesh1.position.set(5, 0, 0);
    const mesh2 = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial());

    const fill: FillPolygonData = {
      id: 'f1',
      groupId: 'g-vis',
      guideId: null,
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: [0, 0, 0],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [0, 0],
        [2, 0],
        [2, 2],
        [0, 2],
      ],
      material: createDefaultMaterial(),
    };
    const fillGeo = buildFillGeometry(fill);
    const fillMesh = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial());

    const obj = exportSceneToOBJ(
      [s1, s2],
      groups,
      (id) => (id === 's1' ? mesh1 : id === 's2' ? mesh2 : undefined),
      [fill],
      (id) => (id === 'f1' ? fillMesh : undefined),
    );

    expect(obj).toContain('o Visible_Layer');
    expect(obj).not.toContain('Hidden_Layer');
    expect(obj).toMatch(/^v /m);
    expect(obj).toMatch(/^vn /m);
    expect(obj).toMatch(/^f /m);
    // Mesh1 translated to x=5 so vertices must reflect world transform.
    expect(obj).toContain('v 5.5 ');

    boxGeo.dispose();
    fillGeo.dispose();
    (mesh1.material as THREE.Material).dispose();
    (mesh2.material as THREE.Material).dispose();
    (fillMesh.material as THREE.Material).dispose();
  });
});

describe('VideoExporter timelapse mode', () => {
  it('steps cleanly across timelapse frames from 0 to 1 and resolves with a valid WebM blob', async () => {
    installMockMediaRecorder();
    const stopTrack = vi.fn();
    const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
    const canvas = { captureStream: vi.fn(() => stream) } as unknown as HTMLCanvasElement;
    const cleanup = vi.fn();
    const progresses: number[] = [];
    const seenModes: VideoExportMode[] = [];

    const driver: VideoExportDriver = {
      canvas,
      prepareRecording: () => cleanup,
      stepFrame: (mode, _dtSec, progress) => {
        seenModes.push(mode);
        progresses.push(progress);
        return progress < 1;
      },
      renderFrame: vi.fn(),
      getBookmarkCount: () => 0,
    };

    const blob = await recordCanvasVideo(driver, {
      mode: 'timelapse',
      fps: 10,
      durationSec: 0.2,
    });

    expect(blob.type).toContain('video/webm');
    expect(blob.size).toBeGreaterThan(0);
    expect(seenModes.every((m) => m === 'timelapse')).toBe(true);
    expect(progresses[0]).toBe(0);
    expect(progresses[progresses.length - 1]).toBe(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });
});

describe('GuratSerializer radialSymmetry & GuratEngine contract', () => {
  it('persists and restores optional radialSymmetry cleanly', () => {
    const project = createDefaultProject('rad-test', 'Radial Test');
    project.radialSymmetry = {
      enabled: true,
      axis: 'z',
      count: 12,
      origin: [1.5, -0.5, 2.25],
    };

    const json = serializeGuratProject(project);
    const result = deserializeGuratProject(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.project.radialSymmetry).toEqual({
      enabled: true,
      axis: 'z',
      count: 12,
      origin: [1.5, -0.5, 2.25],
    });
  });

  it('exposes all Pro Studio methods on GuratEngine.prototype and default snapshot fields', () => {
    const proto = GuratEngine.prototype as unknown as Record<string, unknown>;
    for (const method of [
      'setRadialSymmetry',
      'pickColorAt',
      'smoothSelectedStrokes',
      'simplifySelectedStrokes',
      'adjustSelectedStrokeThickness',
      'setCurveEditMode',
      'setCameraProjection',
      'toggleCameraProjection',
      'setSnapToEndpoint',
      'exportOBJ',
    ]) {
      expect(typeof proto[method], `missing ${method}`).toBe('function');
    }

    const snap = createDefaultEngineSnapshot();
    expect(snap.radialSymmetry).toEqual(createDefaultRadialSymmetry());
    expect(snap.editingCurveStrokeId).toBeNull();
    expect(snap.cameraProjection).toBe('perspective');
    expect(snap.snapToEndpoint).toBe(false);
  });
});
