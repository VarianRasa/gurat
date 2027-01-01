import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  TimelineManager,
  computeAnimationDurationSec,
  expandAnimationPlaybackFrames,
  getFrameHold,
} from '../../../src/engine/animation/TimelineManager';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import { BookmarkSequencer } from '../../../src/engine/camera/BookmarkSequencer';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { EventBus } from '../../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  GuratEngine,
  type EngineSnapshot,
  type GuratEngineEvents,
} from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  type FillPolygonData,
  type StrokeData,
  type Vec3,
} from '../../../src/engine/core/types';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { generateShapeStrokePoints } from '../../../src/engine/tools/DrawShapeMath';
import { ToolController } from '../../../src/engine/tools/ToolController';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { BookmarksBar } from '../../../src/ui/components/BookmarksBar';
import { ExportModal } from '../../../src/ui/components/ExportModal';
import { TimelineBar } from '../../../src/ui/components/TimelineBar';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';

function makeLineStroke(
  id: string,
  start: Vec3,
  end: Vec3,
  groupId: string,
  frameIndex?: number,
): StrokeData {
  return {
    id,
    groupId,
    guideId: null,
    ...(frameIndex !== undefined ? { frameIndex } : {}),
    brushId: 'technical-pen',
    size: 0.04,
    material: createDefaultMaterial(),
    points: generateShapeStrokePoints('line', start, end, [0, 0, 1]),
  };
}

function buildValidWebmBytes(): Uint8Array {
  const buf = new Uint8Array(180);
  buf.set([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01], 0);
  buf.set([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d], 20);
  buf.set([0x1f, 0x43, 0xb6, 0x75, 0x01, 0x00, 0x00, 0x00], 112);
  return buf;
}

function installRecorderMock() {
  class MockMediaRecorder {
    static isTypeSupported = vi.fn(() => true);
    state: 'inactive' | 'recording' = 'inactive';
    mimeType: string;
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    onstop: (() => void) | null = null;
    constructor(_s: MediaStream, opts?: { mimeType?: string }) {
      this.mimeType = opts?.mimeType ?? 'video/webm;codecs=vp9';
    }
    start() {
      this.state = 'recording';
    }
    requestData() {}
    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      this.ondataavailable?.({
        data: new Blob([buildValidWebmBytes() as BlobPart], { type: this.mimeType }),
      });
      this.onstop?.();
    }
  }
  vi.stubGlobal('MediaRecorder', MockMediaRecorder);
}

function createHeadlessAnimeEngine() {
  const engine = Object.create(GuratEngine.prototype) as GuratEngine & Record<string, unknown>;
  const events = new EventBus<GuratEngineEvents>();
  const history = new CommandHistory();
  const stage = new StageManager();
  const canvases = new CanvasPlaneManager();
  const guides = new GuideManager();
  const cameraRig = new CameraRig(16 / 9);
  const bookmarks = new BookmarkSequencer();
  const timeline = new TimelineManager();
  const textures = new BrushTextureFactory();
  const materialFactory = new StrokeMaterialFactory(textures);

  const strokes = new Map<string, StrokeData>();
  const strokeMeshes = new Map<string, THREE.Mesh>();
  const fills = new Map<string, FillPolygonData>();
  const fillMeshes = new Map<string, THREE.Mesh>();
  const strokesRoot = new THREE.Group();
  const fillsRoot = new THREE.Group();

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

  const renderedFrames: Array<{ frameIndex: number; azimuth: number }> = [];
  const requestFrame = vi.fn();

  Object.assign(engine, {
    disposed: false,
    videoRecordingActive: false,
    events,
    history,
    stage,
    canvases,
    guides,
    cameraRig,
    bookmarks,
    timeline,
    textures,
    materialFactory,
    tools,
    strokes,
    strokeMeshes,
    outlineMeshes: new Map(),
    fills,
    fillMeshes,
    strokesRoot,
    fillsRoot,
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
        renderedFrames.push({
          frameIndex: timeline.getConfig().currentFrame,
          azimuth: cameraRig.getState().azimuth,
        });
      }),
    },
    scene: new THREE.Scene(),
    gridHelper: new THREE.Object3D(),
    mirrorGroup: new THREE.Group(),
    overlaysRoot: new THREE.Group(),
    hadTransientBookmarkEnv: false,
    hadTransientBookmarkHinges: false,
    shaderClockSec: 0,
    strokeIdSeq: 1,
    fillIdSeq: 1,
    applyEnvironmentToScene: vi.fn(),
    syncArtworkRenderStates: vi.fn(),
    syncGroupModifiers: vi.fn(),
    updateSelectionOverlay: vi.fn(),
    emitSnapshot: vi.fn(),
    emitToast: vi.fn(),
    pruneSelection: vi.fn(),
    addStrokeInternal: (s: StrokeData) => strokes.set(s.id, structuredClone(s)),
    removeStrokeInternal: (id: string) => strokes.delete(id),
    addFillInternal: (f: FillPolygonData) => fills.set(f.id, structuredClone(f)),
    removeFillInternal: (id: string) => fills.delete(id),
  });

  return {
    engine: engine as GuratEngine,
    history,
    stage,
    bookmarks,
    timeline,
    strokes,
    fills,
    renderedFrames,
    dispose: () => {
      materialFactory.dispose();
      textures.dispose();
    },
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Anime Cel Timing, Holds, Range, Reorder/Delete, and Cinematic Camera Sync', () => {
  it('supports cel holds, custom playback range, and loop timing in TimelineManager', () => {
    const tm = new TimelineManager({
      enabled: true,
      frameCount: 12,
      fps: 12,
      loop: true,
      frameHolds: { 0: 3, 1: 2, 2: 4 },
      playbackStart: 0,
      playbackEnd: 2,
    });

    const expanded = expandAnimationPlaybackFrames(tm.getConfig());
    expect(expanded).toEqual([0, 0, 0, 1, 1, 2, 2, 2, 2]);
    expect(computeAnimationDurationSec(tm.getConfig())).toBeCloseTo(9 / 12, 5);

    tm.play();
    expect(tm.getConfig().currentFrame).toBe(0);
    // 2/12s is still inside Frame 0's 3-frame hold
    expect(tm.tick(2 / 12)).toBe(false);
    expect(tm.getConfig().currentFrame).toBe(0);
    // Another 1/12s (total 3/12s) advances to Frame 1
    expect(tm.tick(1 / 12)).toBe(true);
    expect(tm.getConfig().currentFrame).toBe(1);
    // Frame 1 holds for 2/12s -> advances to Frame 2
    expect(tm.tick(2 / 12)).toBe(true);
    expect(tm.getConfig().currentFrame).toBe(2);
    // Frame 2 holds for 4/12s -> loops cleanly back to playbackStart (Frame 0)
    expect(tm.tick(4 / 12)).toBe(true);
    expect(tm.getConfig().currentFrame).toBe(0);
  });

  it('executes full undoable anime cel workflow (static bg + animated cels, holds, reorder, delete, save/load, and cinematic camera-synced WebM export)', async () => {
    vi.useFakeTimers();
    installRecorderMock();
    const h = createHeadlessAnimeEngine();

    try {
      // 1. Static background group (frameIndex undefined) + Character group (animated cels)
      const bgGroup = h.stage.getGroups()[0];
      const charGroup = h.stage.createGroup('Character');
      h.strokes.set('bg-horizon', makeLineStroke('bg-horizon', [-3, 0, -1], [3, 0, -1], bgGroup.id));
      // 6 animated multi-stroke character poses across frames 0..5
      for (let f = 0; f < 6; f++) {
        h.strokes.set(`char-body-${f}`, makeLineStroke(`char-body-${f}`, [f * 0.4, 0, 0], [f * 0.4, 1, 0], charGroup.id, f));
        h.strokes.set(`char-arm-${f}`, makeLineStroke(`char-arm-${f}`, [f * 0.4, 0.7, 0], [f * 0.4 + 0.3, 0.9, 0], charGroup.id, f));
      }
      h.timeline.setConfig({ enabled: true, frameCount: 12, fps: 12 });

      // 2. Set cel holds (4x on key poses) -> total 6 cels with holds = 24 ticks = 2.0s at 12 FPS!
      for (let f = 0; f < 6; f++) {
        h.engine.setFrameHold(f, 4);
      }
      expect(getFrameHold(h.timeline.getConfig(), 0)).toBe(4);
      expect(computeAnimationDurationSec(h.timeline.getConfig(), [0, 1, 2, 3, 4, 5], true)).toBeCloseTo(2.0, 5);

      // 3. Reorder cel 0 -> right (swaps frame 0 and frame 1) + Undo restores exact assignment
      h.engine.setCurrentFrame(0);
      h.engine.moveCurrentFrame('right');
      expect(h.strokes.get('char-body-0')?.frameIndex).toBe(1);
      expect(h.strokes.get('char-body-1')?.frameIndex).toBe(0);
      h.history.undo();
      expect(h.strokes.get('char-body-0')?.frameIndex).toBe(0);
      expect(h.strokes.get('char-body-1')?.frameIndex).toBe(1);

      // 4. Delete frame 5 (removes frame 5 strokes & shrinks frameCount) + Undo restores completely
      h.engine.setCurrentFrame(5);
      h.engine.deleteCurrentFrame();
      expect(h.strokes.has('char-body-5')).toBe(false);
      expect(h.timeline.getConfig().frameCount).toBe(11);
      h.history.undo();
      expect(h.strokes.has('char-body-5')).toBe(true);
      expect(h.timeline.getConfig().frameCount).toBe(12);
      expect(getFrameHold(h.timeline.getConfig(), 5)).toBe(4);

      // 5. Set custom range (0..5) and verify .gurat save & reload round-trip + prototype-pollution guard
      h.engine.setAnimationRange(0, 5);
      const baseProj = createDefaultProject('anime-demo', 'Anime Demo');
      const json = serializeGuratProject({
        ...baseProj,
        animation: h.timeline.serialize(),
        groups: h.stage.getGroups(),
        strokes: Array.from(h.strokes.values()),
      });
      const reopened = deserializeGuratProject(json);
      expect(reopened.ok).toBe(true);
      if (reopened.ok) {
        expect(reopened.project.animation?.frameHolds).toEqual({
          0: 4,
          1: 4,
          2: 4,
          3: 4,
          4: 4,
          5: 4,
        });
        expect(reopened.project.animation?.playbackStart).toBe(0);
        expect(reopened.project.animation?.playbackEnd).toBe(5);
        expect(reopened.project.strokes.find((s) => s.id === 'bg-horizon')?.frameIndex).toBeUndefined();
      }

      const pollutedJson = JSON.stringify({
        ...baseProj,
        animation: {
          ...h.timeline.serialize(),
          frameHolds: JSON.parse('{"__proto__": 3}'),
        },
      });
      expect(deserializeGuratProject(pollutedJson).ok).toBe(false);

      // 6. Add 2 Camera Bookmarks + customize shot transitionMs (undoable)
      const b1 = h.bookmarks.addBookmark({
        name: 'Shot 1',
        camera: { target: [0, 0, 0], azimuth: 0, polar: 1.0, distance: 8, fov: 40 },
        thumbnailDataUrl: null,
        transitionMs: 1200,
      });
      const b2 = h.bookmarks.addBookmark({
        name: 'Shot 2',
        camera: { target: [0, 0, 0], azimuth: Math.PI / 2, polar: 1.0, distance: 8, fov: 40 },
        thumbnailDataUrl: null,
        transitionMs: 1200,
      });
      h.engine.setBookmarkTransitionMs(b2.id, 3000);
      expect(h.bookmarks.getBookmark(b2.id)?.transitionMs).toBe(3000);
      h.history.undo();
      expect(h.bookmarks.getBookmark(b2.id)?.transitionMs).toBe(1200);
      expect(b1.id).toBeTruthy();

      // 7. Export Cinematic Camera-Synced Anime Sequence (2.0s = 24 ticks at 12 FPS)
      h.renderedFrames.length = 0;
      const exportPromise = h.engine.recordVideo({
        mode: 'animation',
        includeCameraMotion: true,
      });
      await vi.runAllTimersAsync();
      const blob = await exportPromise;
      expect(blob.size).toBeGreaterThan(110);

      // First 24 rendered ticks are the expanded anime frames (0x4, 1x4, ..., 5x4),
      // plus 1 closing hold redraw and 1 restore render.
      const animTicks = h.renderedFrames.slice(0, 24);
      expect(animTicks[0].frameIndex).toBe(0);
      expect(animTicks[3].frameIndex).toBe(0);
      expect(animTicks[4].frameIndex).toBe(1);
      expect(animTicks[20].frameIndex).toBe(5);
      expect(animTicks[23].frameIndex).toBe(5);

      // Camera moved smoothly across the 2.0s animation from Shot 1 (azimuth ~0) to Shot 2 (~PI/2)
      expect(animTicks[0].azimuth).toBeLessThan(0.1);
      expect(animTicks[12].azimuth).toBeGreaterThan(0.4);
      expect(animTicks[23].azimuth).toBeGreaterThan(1.4);
      // Original bookmark transitionMs preserved
      expect(h.bookmarks.getBookmark(b2.id)?.transitionMs).toBe(1200);
    } finally {
      h.dispose();
    }
  });

  it('wires TimelineBar timing/range/reorder/delete, BookmarksBar shot duration, and ExportModal camera-synced anime toggle', () => {
    const events = new EventBus<GuratEngineEvents>();
    let snapshot: EngineSnapshot = {
      ...createDefaultEngineSnapshot(),
      populatedFrames: [0, 1, 2],
      animation: {
        ...createDefaultEngineSnapshot().animation,
        enabled: true,
        frameCount: 6,
        fps: 12,
        currentFrame: 1,
        frameHolds: { 1: 3 },
      },
      bookmarks: [
        {
          id: 'bm-1',
          name: 'Shot 1',
          camera: { target: [0, 0, 0], azimuth: 0, polar: 1, distance: 8, fov: 40 },
          thumbnailDataUrl: null,
          transitionMs: 1200,
        },
        {
          id: 'bm-2',
          name: 'Shot 2',
          camera: { target: [0, 0, 0], azimuth: 1, polar: 1, distance: 8, fov: 40 },
          thumbnailDataUrl: null,
          transitionMs: 2000,
        },
      ],
    };
    const mockEngine = {
      events,
      getSnapshot: () => snapshot,
      setFrameHold: vi.fn(),
      moveCurrentFrame: vi.fn(),
      deleteCurrentFrame: vi.fn(),
      setAnimationRange: vi.fn(),
      setAnimationLoop: vi.fn(),
      setBookmarkTransitionMs: vi.fn(),
      setCurrentFrame: vi.fn(),
      stepAnimationFrame: vi.fn(),
      playAnimation: vi.fn(),
      pauseAnimation: vi.fn(),
      setAnimationEnabled: vi.fn(),
      setAnimationFps: vi.fn(),
      setOnionSkin: vi.fn(),
      addAnimationFrame: vi.fn(),
      duplicateCurrentFrame: vi.fn(),
      clearCurrentFrame: vi.fn(),
      flyToBookmark: vi.fn(),
      updateBookmarkToCurrentView: vi.fn(),
      deleteBookmark: vi.fn(),
      captureBookmark: vi.fn(),
      stepBookmark: vi.fn(),
      playBookmarks: vi.fn(),
      pauseBookmarks: vi.fn(),
      setBookmarkSpeed: vi.fn(),
    } as unknown as GuratEngine;

    const detach = useGuratStore.getState().attachEngine(mockEngine);
    useGuratStore.setState({ timelineOpen: true, bookmarksOpen: false });
    const onExportVideo = vi.fn();

    try {
      render(
        <>
          <TimelineBar />
          <ExportModal
            open
            projectName="Anime Scene"
            bookmarkCount={2}
            strokeCount={8}
            fillCount={2}
            populatedFrameCount={3}
            animationFps={12}
            animationDurationSec={2.0}
            onClose={vi.fn()}
            onExportImage={vi.fn()}
            onExportGLB={vi.fn()}
            onExportOBJ={vi.fn()}
            onSaveGurat={vi.fn()}
            onExportVideo={onExportVideo}
          />
        </>,
      );

      // Open Cel Timing & Range panel
      fireEvent.click(screen.getByRole('button', { name: 'Cel timing and range' }));
      fireEvent.click(screen.getByRole('button', { name: 'Move frame earlier' }));
      expect(mockEngine.moveCurrentFrame).toHaveBeenCalledWith('left');
      fireEvent.click(screen.getByRole('button', { name: 'Delete frame' }));
      expect(mockEngine.deleteCurrentFrame).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Set range start' }));
      expect(mockEngine.setAnimationRange).toHaveBeenCalledWith(1, null);
      fireEvent.click(screen.getByRole('button', { name: 'Loop playback' }));
      expect(mockEngine.setAnimationLoop).toHaveBeenCalledWith(false);

      // ExportModal: enable Include Bookmark Camera Motion and export Animation Sequence
      expect(screen.getByText(/Exports silent WebM( or MP4)? video/i)).toBeTruthy();
      fireEvent.click(screen.getByRole('switch', { name: 'Include bookmark camera motion' }));
      fireEvent.click(screen.getByRole('button', { name: /Animation Sequence \(WebM\)/i }));
      expect(onExportVideo).toHaveBeenCalledWith({
        mode: 'animation',
        durationSec: 5,
        includeCameraMotion: true,
      });

      // BookmarksBar shot transition duration button
      cleanup();
      useGuratStore.setState({ timelineOpen: false, bookmarksOpen: true });
      render(<BookmarksBar />);
      fireEvent.click(screen.getByRole('button', { name: 'Transition duration for Shot 1' }));
      expect(mockEngine.setBookmarkTransitionMs).toHaveBeenCalledWith('bm-1', 2000);
    } finally {
      useGuratStore.setState({ timelineOpen: false, bookmarksOpen: false });
      detach();
    }
  });
});
