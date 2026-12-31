import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  isHeaderOnlyWebmBytes,
  recordCanvasVideo,
  type VideoExportDriver,
} from '../../../src/engine/export/VideoExporter';
import { BookmarkSequencer } from '../../../src/engine/camera/BookmarkSequencer';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { EventBus } from '../../../src/engine/core/EventBus';
import { GuratEngine, type GuratEngineEvents } from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  type FillPolygonData,
} from '../../../src/engine/core/types';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import {
  buildFillGeometry,
  computeCoplanarFillLayerMap,
} from '../../../src/engine/fills/FillGeometryBuilder';
import { exportSceneToOBJ } from '../../../src/engine/export/ObjExporter';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { TimelineManager } from '../../../src/engine/animation/TimelineManager';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';

function buildSampleWebmHeaderBytes(withCluster: boolean): Uint8Array {
  // Real EBML header + "webm" DocType (110 bytes without cluster, or + Cluster ID 1F 43 B6 75)
  const buf = new Uint8Array(withCluster ? 160 : 110);
  buf.set([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01], 0);
  // "webm"
  buf.set([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d], 20);
  if (withCluster) {
    buf.set([0x1f, 0x43, 0xb6, 0x75, 0x01, 0x00, 0x00, 0x00], 112);
  }
  return buf;
}

function installRecorderMock(payloadBytes?: Uint8Array) {
  const startArgs: Array<number | undefined> = [];
  const stopTimes: number[] = [];
  const requestDataSpy = vi.fn();

  class MockMediaRecorder {
    static isTypeSupported = vi.fn(() => true);
    state: 'inactive' | 'recording' = 'inactive';
    mimeType: string;
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    onstop: (() => void) | null = null;

    constructor(_stream: MediaStream, opts?: { mimeType?: string }) {
      this.mimeType = opts?.mimeType ?? 'video/webm;codecs=vp9';
    }

    start(timeslice?: number) {
      this.state = 'recording';
      startArgs.push(timeslice);
    }

    requestData() {
      requestDataSpy();
    }

    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      stopTimes.push(Date.now());
      const bytes = payloadBytes ?? buildSampleWebmHeaderBytes(true);
      this.ondataavailable?.({ data: new Blob([bytes as BlobPart], { type: this.mimeType }) });
      this.onstop?.();
    }
  }

  vi.stubGlobal('MediaRecorder', MockMediaRecorder);
  return { startArgs, stopTimes, requestDataSpy };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Animation Sequence WebM export reliability', () => {
  it('detects 110-byte header-only WebM containers and accepts WebM containers with Cluster frames', () => {
    expect(isHeaderOnlyWebmBytes(buildSampleWebmHeaderBytes(false))).toBe(true);
    expect(isHeaderOnlyWebmBytes(buildSampleWebmHeaderBytes(true))).toBe(false);
    expect(isHeaderOnlyWebmBytes(new Uint8Array([1, 2, 3, 4]))).toBe(false);
  });

  it('rejects a header-only 110-byte WebM recording instead of silently reporting success', async () => {
    vi.useFakeTimers();
    installRecorderMock(buildSampleWebmHeaderBytes(false));
    const requestFrame = vi.fn();
    const driver: VideoExportDriver = {
      canvas: {
        captureStream: vi.fn(() => ({
          getTracks: () => [{ stop: vi.fn(), requestFrame }],
          getVideoTracks: () => [{ stop: vi.fn(), requestFrame }],
        })),
      } as unknown as HTMLCanvasElement,
      prepareRecording: () => vi.fn(),
      stepFrame: vi.fn(() => false),
      renderFrame: vi.fn(),
      getBookmarkCount: () => 0,
    };

    const promise = recordCanvasVideo(driver, {
      mode: 'animation',
      fps: 12,
      durationSec: 1 / 12,
    });
    const expectation = expect(promise).rejects.toThrow(/no video frames/i);
    await vi.runAllTimersAsync();
    await expectation;
  });

  it('holds the final frame for its full duration and pushes captured frames across 1, 2, and 6 frames at 6/12/24 FPS', async () => {
    for (const { frames, fps } of [
      { frames: 1, fps: 12 },
      { frames: 2, fps: 12 },
      { frames: 2, fps: 24 },
      { frames: 6, fps: 12 },
      { frames: 3, fps: 6 },
    ]) {
      vi.useFakeTimers();
      const startMs = 5_000_000;
      vi.setSystemTime(startMs);
      const { stopTimes, requestDataSpy } = installRecorderMock(buildSampleWebmHeaderBytes(true));
      const requestFrame = vi.fn();
      const captureStream = vi.fn(() => ({
        getTracks: () => [{ stop: vi.fn(), requestFrame }],
        getVideoTracks: () => [{ stop: vi.fn(), requestFrame }],
      }));
      let rendered = 0;
      const renderFrame = vi.fn();
      const driver: VideoExportDriver = {
        canvas: { captureStream } as unknown as HTMLCanvasElement,
        prepareRecording: () => vi.fn(),
        stepFrame: vi.fn(() => {
          rendered += 1;
          return rendered < frames;
        }),
        renderFrame,
        getBookmarkCount: () => 0,
      };

      const promise = recordCanvasVideo(driver, {
        mode: 'animation',
        fps,
        durationSec: frames / fps,
      });
      await vi.runAllTimersAsync();
      const blob = await promise;

      expect(blob.size).toBeGreaterThan(110);
      expect(captureStream).toHaveBeenCalledWith(Math.max(30, fps));
      // N animated frames + closing hold redraw (+ intermediate hold redraws for 1-frame cold start)
      if (frames === 1) {
        expect(renderFrame.mock.calls.length).toBeGreaterThanOrEqual(frames + 2);
        expect(requestFrame.mock.calls.length).toBeGreaterThanOrEqual(frames + 2);
      } else {
        expect(renderFrame).toHaveBeenCalledTimes(frames + 1);
        expect(requestFrame).toHaveBeenCalledTimes(frames + 1);
      }
      expect(requestDataSpy).toHaveBeenCalledTimes(1);
      // Total recording duration MUST cover at least all N * (1000 / fps) ms (final frame NOT cut at 0ms!)
      const expectedMinMs = frames * Math.round(1000 / fps);
      expect(stopTimes[0] - startMs).toBeGreaterThanOrEqual(expectedMinMs);
      vi.useRealTimers();
    }
  });
});

describe('Bookmark Flythrough (sequence) duration scaling & Turntable parity', () => {
  function createHeadlessVideoEngine() {
    const engine = Object.create(GuratEngine.prototype) as GuratEngine & Record<string, unknown>;
    const events = new EventBus<GuratEngineEvents>();
    const stage = new StageManager();
    const canvases = new CanvasPlaneManager();
    const guides = new GuideManager();
    const cameraRig = new CameraRig(16 / 9);
    const bookmarks = new BookmarkSequencer();
    const timeline = new TimelineManager();
    const textures = new BrushTextureFactory();
    const materialFactory = new StrokeMaterialFactory(textures);

    const requestFrame = vi.fn();
    const renderedAzimuths: number[] = [];

    Object.assign(engine, {
      disposed: false,
      videoRecordingActive: false,
      events,
      stage,
      canvases,
      guides,
      cameraRig,
      bookmarks,
      timeline,
      materialFactory,
      lights: { getOverlayObjects: () => [] },
      renderer: {
        domElement: {
          captureStream: vi.fn(() => ({
            getTracks: () => [{ stop: vi.fn(), requestFrame }],
            getVideoTracks: () => [{ stop: vi.fn(), requestFrame }],
          })),
        },
      },
      postProcessing: {
        render: vi.fn(() => {
          renderedAzimuths.push(cameraRig.getState().azimuth);
        }),
      },
      scene: new THREE.Scene(),
      gridHelper: new THREE.Object3D(),
      mirrorGroup: new THREE.Group(),
      overlaysRoot: new THREE.Group(),
      strokes: new Map(),
      strokeMeshes: new Map(),
      outlineMeshes: new Map(),
      fills: new Map(),
      fillMeshes: new Map(),
      hadTransientBookmarkEnv: false,
      hadTransientBookmarkHinges: false,
      shaderClockSec: 0,
      applyEnvironmentToScene: vi.fn(),
      syncArtworkRenderStates: vi.fn(),
      syncGroupModifiers: vi.fn(),
      updateSelectionOverlay: vi.fn(),
      emitSnapshot: vi.fn(),
    });

    return {
      engine: engine as GuratEngine,
      bookmarks,
      renderedAzimuths,
      dispose: () => {
        materialFactory.dispose();
        textures.dispose();
      },
    };
  }

  it('scales a 2-bookmark flythrough (1.2s default) to match requested 5s Video Duration and restores bookmarks afterwards', async () => {
    vi.useFakeTimers();
    const startMs = 9_000_000;
    vi.setSystemTime(startMs);
    const { stopTimes } = installRecorderMock(buildSampleWebmHeaderBytes(true));
    const h = createHeadlessVideoEngine();

    try {
      h.bookmarks.addBookmark({
        name: 'Shot 1',
        camera: { target: [0, 0, 0], azimuth: 0, polar: 1.0, distance: 8, fov: 40 },
        thumbnailDataUrl: null,
        transitionMs: 1200,
      });
      h.bookmarks.addBookmark({
        name: 'Shot 2',
        camera: { target: [0, 0, 0], azimuth: Math.PI / 2, polar: 1.0, distance: 8, fov: 40 },
        thumbnailDataUrl: null,
        transitionMs: 1200,
      });

      const promise = h.engine.recordVideo({ mode: 'sequence', durationSec: 5, fps: 30 });
      await vi.runAllTimersAsync();
      const blob = await promise;

      expect(blob.size).toBeGreaterThan(110);
      // 5s at 30 FPS should produce ~150 frames over ~5000ms (NOT 36 frames / 1200ms!)
      expect(h.renderedAzimuths.length).toBeGreaterThanOrEqual(145);
      expect(h.renderedAzimuths.length).toBeLessThanOrEqual(155);
      expect(stopTimes[0] - startMs).toBeGreaterThanOrEqual(4850);
      // Camera smoothly moved from ~0 to ~PI/2 during recording, then restored to PI/4 on cleanup
      expect(h.renderedAzimuths[0]).toBeLessThan(0.1);
      expect(h.renderedAzimuths[h.renderedAzimuths.length - 2]).toBeCloseTo(Math.PI / 2, 2);
      expect(h.renderedAzimuths[h.renderedAzimuths.length - 1]).toBeCloseTo(Math.PI / 4, 2);

      // Original bookmark transitionMs (1200ms) is completely preserved after export
      expect(h.bookmarks.getBookmarks()[1].transitionMs).toBe(1200);

      // Comparator: Turntable 5s still renders ~151 frames over ~5000ms across 360 degrees
      h.renderedAzimuths.length = 0;
      const tStart = Date.now();
      const turnPromise = h.engine.recordVideo({ mode: 'turntable', durationSec: 5, fps: 30 });
      await vi.runAllTimersAsync();
      const turnBlob = await turnPromise;
      expect(turnBlob.size).toBeGreaterThan(110);
      expect(h.renderedAzimuths.length).toBeGreaterThanOrEqual(150);
      expect(stopTimes[1] - tStart).toBeGreaterThanOrEqual(4900);
    } finally {
      h.dispose();
    }
  });
});

describe('Coplanar nested & overlapping Fill layering (zero z-fighting)', () => {
  function makeRectFill(
    id: string,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: string,
    groupId = 'group-1',
    z = 1.0,
  ): FillPolygonData {
    return {
      id,
      groupId,
      guideId: 'cube-1',
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: [0, 0, z],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      material: { ...createDefaultMaterial(), color },
    };
  }

  it('separates nested coplanar fills (blue window over cream wall) cleanly while keeping siblings on the same stack level and below strokes', () => {
    const wall = makeRectFill('wall', -1, -1, 1, 1, '#F3D9A6');
    const winLeft = makeRectFill('win-left', -0.7, -0.3, -0.1, 0.4, '#83B7C8');
    const winRight = makeRectFill('win-right', 0.2, -0.3, 0.8, 0.4, '#83B7C8');
    const sticker = makeRectFill('sticker', -0.5, -0.1, -0.3, 0.1, '#ef4444');
    const backWall = makeRectFill('back-wall', -1, -1, 1, 1, '#F3D9A6', 'group-1', -1.0);

    const map = computeCoplanarFillLayerMap([wall, winLeft, winRight, sticker, backWall]);

    // Wall (base) sits at z + 0; both non-overlapping windows sit at stackIndex = 1 (+0.0007)
    expect(map.get('wall')!.stackIndex).toBe(0);
    expect(map.get('wall')!.normalOffset[2]).toBe(0);
    expect(map.get('win-left')!.stackIndex).toBe(1);
    expect(map.get('win-right')!.stackIndex).toBe(1);
    expect(map.get('win-left')!.normalOffset[2]).toBeCloseTo(0.0007, 6);
    expect(map.get('win-right')!.normalOffset[2]).toBeCloseTo(0.0007, 6);
    // Detail on top of window sits at stackIndex = 2 (+0.0014), still < flat stroke SURFACE_BIAS (0.002)
    expect(map.get('sticker')!.stackIndex).toBe(2);
    expect(map.get('sticker')!.normalOffset[2]).toBeCloseTo(0.0014, 6);
    expect(map.get('sticker')!.normalOffset[2]).toBeLessThan(0.002);
    expect(map.get('sticker')!.renderOrder).toBeLessThan(0);
    expect(map.get('win-left')!.renderOrder).toBeGreaterThan(map.get('wall')!.renderOrder);
    expect(map.get('win-left')!.polygonOffsetUnits).toBeLessThan(map.get('wall')!.polygonOffsetUnits);

    // Opposite Cube face (z = -1) is NOT coplanar with front face -> untouched at stackIndex 0, renderOrder -1
    expect(map.get('back-wall')!.hasCoplanarOverlap).toBe(false);
    expect(map.get('back-wall')!.renderOrder).toBe(-1);

    // Group order overrides stacking order when fills live on different groups
    const groupOrder = new Map<string, number>([
      ['group-detail', 0],
      ['group-base', 1],
    ]);
    const gA = makeRectFill('g-a', -1, -1, 1, 1, '#F3D9A6', 'group-base');
    const gB = makeRectFill('g-b', -0.5, -0.5, 0.5, 0.5, '#83B7C8', 'group-detail');
    const groupMap = computeCoplanarFillLayerMap([gA, gB], groupOrder);
    expect(groupMap.get('g-b')!.stackIndex).toBe(0);
    expect(groupMap.get('g-a')!.stackIndex).toBe(1);
  });

  it('preserves coplanar separation across save/reload (.gurat) and bakes separated Z into OBJ export', () => {
    const wall = makeRectFill('wall', -1, -1, 1, 1, '#F3D9A6');
    const win = makeRectFill('win', -0.4, -0.4, 0.4, 0.4, '#83B7C8');
    const project = createDefaultProject('coplanar-proj', 'Coplanar Fill');
    project.fills = [wall, win];

    const json = serializeGuratProject(project);
    const parsed = deserializeGuratProject(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // Reloaded fills get exact deterministic separation again
    const placements = computeCoplanarFillLayerMap(parsed.project.fills);
    const meshes = new Map<string, THREE.Mesh>();
    try {
      for (const fill of parsed.project.fills) {
        const mesh = new THREE.Mesh(buildFillGeometry(fill), new THREE.MeshBasicMaterial());
        const p = placements.get(fill.id)!;
        mesh.position.set(p.normalOffset[0], p.normalOffset[1], p.normalOffset[2]);
        meshes.set(fill.id, mesh);
      }

      const obj = exportSceneToOBJ(
        [],
        parsed.project.groups,
        () => undefined,
        parsed.project.fills,
        (id) => meshes.get(id),
      );
      // Wall vertices sit at z=1 while Window vertices sit at z=1.0007 (zero z-fighting in exported 3D mesh!)
      expect(obj).toContain(' 1\n');
      expect(obj).toContain(' 1.0007\n');
    } finally {
      for (const m of meshes.values()) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    }
  });
});
