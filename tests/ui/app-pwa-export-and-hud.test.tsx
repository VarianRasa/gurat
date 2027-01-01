// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import { createDefaultProject, type GuratProject } from '../../src/engine/core/types';
import { getVideoFileExtension } from '../../src/engine/export/VideoExporter';
import { CanvasMeasureHud } from '../../src/ui/components/CanvasMeasureHud';
import {
  useGuratStore,
  type BeforeInstallPromptEvent,
} from '../../src/ui/store/useGuratStore';

interface MockEngineHandle {
  engine: GuratEngine;
  events: EventBus<GuratEngineEvents>;
  emitSnapshot: (patch: Partial<EngineSnapshot>) => void;
}

let activeMockEngine: MockEngineHandle | null = null;

function createMockEngine(initial?: Partial<EngineSnapshot>): MockEngineHandle {
  const events = new EventBus<GuratEngineEvents>();
  let project: GuratProject = createDefaultProject('pwa-hud-test', 'Studio Test');
  let snapshot: EngineSnapshot = {
    ...createDefaultEngineSnapshot(),
    ...initial,
  };

  const emitSnapshot = (patch: Partial<EngineSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    events.emit('snapshot', snapshot);
  };

  const engine = {
    events,
    getSnapshot: () => snapshot,
    setProjectMeta: vi.fn((id: string, name: string) => {
      project = { ...project, id, name };
      emitSnapshot({ projectId: id, projectName: name });
    }),
    hydrateProject: vi.fn((next: GuratProject) => {
      project = { ...next };
      emitSnapshot({
        projectId: next.id,
        projectName: next.name,
        strokeCount: next.strokes.length,
        activeGroupId: next.activeGroupId,
        activeGuideId: next.activeGuideId,
        activeCanvasId: next.activeCanvasId,
        mirror: next.mirror,
        environment: next.environment,
        contextFadeEnabled: next.environment.contextFadeEnabled,
        groups: next.groups,
        guides: next.guides,
        canvases: next.canvases,
        fillCount: next.fills.length,
        bookmarks: next.bookmarks,
      });
    }),
    serializeProject: vi.fn(() => ({
      ...project,
      id: snapshot.projectId,
      name: snapshot.projectName,
      updatedAt: Date.now(),
    })),
    captureThumbnail: vi.fn(() => 'data:image/jpeg;base64,thumb'),
    exportImage: vi.fn(() => 'data:image/png;base64,iVBORw0KGgo='),
    exportGLB: vi.fn(async () => new Uint8Array([103, 108, 84, 70]).buffer),
    setTool: vi.fn(),
    setShapeKind: vi.fn(),
    setBrush: vi.fn(),
    setBrushSize: vi.fn(),
    setBrushOpacity: vi.fn(),
    setStabilization: vi.fn(),
    setPressureEnabled: vi.fn(),
    setMaterialConfig: vi.fn(),
    setMirror: vi.fn(),
    setNavigationMode: vi.fn(),
    setTouchOrbitMode: vi.fn(),
    startDrawGuideMode: vi.fn(),
    addPrimitiveGuide: vi.fn(),
    setActiveGuide: vi.fn(),
    setDefaultPlaneMode: vi.fn(),
    setGuideLock: vi.fn(),
    setIsolateGuide: vi.fn(),
    setGuideVisible: vi.fn(),
    duplicateGuide: vi.fn(),
    deleteGuide: vi.fn(),
    selectGuideForTransform: vi.fn(),
    createGroup: vi.fn(),
    setActiveGroup: vi.fn(),
    renameGroup: vi.fn(),
    setGroupColor: vi.fn(),
    setGroupVisibility: vi.fn(),
    setGroupLocked: vi.fn(),
    toggleSoloGroup: vi.fn(),
    reorderGroup: vi.fn(),
    duplicateGroup: vi.fn(),
    mergeGroupDown: vi.fn(),
    deleteGroup: vi.fn(),
    selectGroupStrokes: vi.fn(),
    updateEnvironment: vi.fn(),
    applyEnvironmentPreset: vi.fn(),
    setTransformMode: vi.fn(),
    setShowGizmo: vi.fn(),
    beginJoystickTransform: vi.fn(),
    applyJoystickTransform: vi.fn(),
    endJoystickTransform: vi.fn(),
    copySelected: vi.fn(),
    pasteClipboard: vi.fn(),
    duplicateSelected: vi.fn(),
    deleteSelected: vi.fn(),
    clearSelection: vi.fn(),
    restyleSelected: vi.fn(),
    snapCamera: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    refreshBrushes: vi.fn(),
    setCurrentFrame: vi.fn((frameIndex: number) => {
      emitSnapshot({
        animation: { ...snapshot.animation, currentFrame: frameIndex },
      });
    }),
    commitCanvasCalibration: vi.fn(() => {
      emitSnapshot({
        measureState: {
          ...snapshot.measureState,
          mode: 'none',
          points: [],
          awaitingInput: false,
        },
      });
      return { ok: true };
    }),
    finishChainDimension: vi.fn(() => {
      emitSnapshot({
        measureState: { ...snapshot.measureState, mode: 'none', points: [] },
      });
      return null;
    }),
    clearCanvasMeasure: vi.fn(() => {
      emitSnapshot({
        measureState: { ...snapshot.measureState, points: [] },
      });
    }),
    setCanvasMeasureMode: vi.fn((mode: EngineSnapshot['measureState']['mode']) => {
      emitSnapshot({
        measureState: { ...snapshot.measureState, mode },
      });
    }),
    updateVolumePushPull: vi.fn((heightMeters: number, wallThicknessMeters?: number) => {
      emitSnapshot({
        pushPullState: {
          ...snapshot.pushPullState,
          previewHeightMeters: heightMeters,
          ...(wallThicknessMeters !== undefined ? { wallThicknessMeters } : {}),
        },
      });
    }),
    finishVolumePushPull: vi.fn(() => {
      emitSnapshot({
        pushPullState: { ...snapshot.pushPullState, active: false },
      });
      return { ok: true };
    }),
    cancelVolumePushPull: vi.fn(() => {
      emitSnapshot({
        pushPullState: { ...snapshot.pushPullState, active: false },
      });
    }),
    rotateAssetPlacementByDeg: vi.fn((deg: number) => {
      emitSnapshot({
        assetPlacementState: {
          ...snapshot.assetPlacementState,
          rotationYRad: snapshot.assetPlacementState.rotationYRad + (deg * Math.PI) / 180,
        },
      });
    }),
    confirmAssetPlacement: vi.fn(() => {
      emitSnapshot({
        assetPlacementState: { ...snapshot.assetPlacementState, active: false },
      });
      return null;
    }),
    cancelAssetPlacement: vi.fn(() => {
      emitSnapshot({
        assetPlacementState: { ...snapshot.assetPlacementState, active: false },
      });
    }),
    dispose: vi.fn(),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot };
}

vi.mock('../../src/ui/components/ViewportCanvas', async () => {
  const React = await import('react');
  const { useGuratStore: store } = await import('../../src/ui/store/useGuratStore');
  return {
    ViewportCanvas: ({ onEngineReady }: { onEngineReady?: (e: GuratEngine) => void }) => {
      React.useEffect(() => {
        const handle = createMockEngine();
        activeMockEngine = handle;
        const detach = store.getState().attachEngine(handle.engine);
        onEngineReady?.(handle.engine);
        return () => {
          detach();
          if (activeMockEngine === handle) {
            activeMockEngine = null;
          }
        };
      }, [onEngineReady]);
      return <div data-testid="gurat-viewport" />;
    },
  };
});

import App from '../../src/App';

describe('useGuratStore PWA install state', () => {
  beforeEach(() => {
    useGuratStore.getState().setPwaInstallEvent(null);
    useGuratStore.getState().clearToast();
  });

  it('tracks setPwaInstallEvent and triggers prompt + clears state on accepted', async () => {
    expect(useGuratStore.getState().pwaInstallAvailable).toBe(false);

    const promptMock = vi.fn(async () => {});
    const fakeEvent: BeforeInstallPromptEvent = {
      prompt: promptMock,
      userChoice: Promise.resolve({ outcome: 'accepted' }),
      preventDefault: vi.fn(),
    };

    useGuratStore.getState().setPwaInstallEvent(fakeEvent);
    expect(useGuratStore.getState().pwaInstallAvailable).toBe(true);

    const accepted = await useGuratStore.getState().triggerPwaInstall();
    expect(accepted).toBe(true);
    expect(promptMock).toHaveBeenCalledTimes(1);
    expect(useGuratStore.getState().pwaInstallAvailable).toBe(false);

    // Calling triggerPwaInstall again with no deferred event returns false cleanly.
    const secondAttempt = await useGuratStore.getState().triggerPwaInstall();
    expect(secondAttempt).toBe(false);
  });
});

describe('getVideoFileExtension', () => {
  it('returns mp4 for video/mp4;codecs=avc1 and webm for video/webm;codecs=vp9', () => {
    expect(getVideoFileExtension('video/mp4;codecs=avc1')).toBe('mp4');
    expect(getVideoFileExtension('video/webm;codecs=vp9')).toBe('webm');
    expect(getVideoFileExtension('')).toBe('webm');
  });
});

describe('CanvasMeasureHud standalone wiring', () => {
  afterEach(() => {
    cleanup();
  });

  it('wires calibration Apply Scale and Escape cancel cleanly', () => {
    const onApplyCalibration = vi.fn();
    const onCancelMeasure = vi.fn();
    const base = createDefaultEngineSnapshot();

    render(
      <CanvasMeasureHud
        measureState={{
          ...base.measureState,
          mode: 'calibrate',
          points: [
            [0, 0, 0],
            [2, 0, 0],
          ],
          worldDistance: 2,
          awaitingInput: true,
        }}
        measurementConfig={base.measurement}
        onApplyCalibration={onApplyCalibration}
        onCancelMeasure={onCancelMeasure}
      />,
    );

    const input = screen.getByLabelText('Known real length');
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /apply scale/i }));
    expect(onApplyCalibration).toHaveBeenCalledWith(5, 'm');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancelMeasure).toHaveBeenCalledTimes(1);
  });

  it('wires asset placement Rotate +45 and Place Here cleanly', () => {
    const onRotateAssetByDeg = vi.fn();
    const onConfirmAssetPlacement = vi.fn();
    const onCancelAssetPlacement = vi.fn();
    const base = createDefaultEngineSnapshot();

    render(
      <CanvasMeasureHud
        assetPlacementState={{
          ...base.assetPlacementState,
          active: true,
          definitionId: 'sofa-3-seat',
          assetName: '3-Seat Sofa',
          widthMeters: 2.2,
          depthMeters: 0.9,
          heightMeters: 0.85,
          rotationYRad: 0,
        }}
        measurementConfig={base.measurement}
        onRotateAssetByDeg={onRotateAssetByDeg}
        onConfirmAssetPlacement={onConfirmAssetPlacement}
        onCancelAssetPlacement={onCancelAssetPlacement}
      />,
    );

    expect(screen.getByTestId('canvas-measure-hud')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /rotate \+45/i }));
    expect(onRotateAssetByDeg).toHaveBeenCalledWith(45);

    fireEvent.click(screen.getByRole('button', { name: /place here/i }));
    expect(onConfirmAssetPlacement).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancelAssetPlacement).toHaveBeenCalledTimes(1);
  });
});

describe('App PWA listener and CanvasMeasureHud keyboard integration', () => {
  const clearDb = async () => {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('gurat-db');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  };

  beforeEach(async () => {
    activeMockEngine = null;
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      studioHubOpen: false,
      settingsOpen: false,
      pwaInstallAvailable: false,
      toastMessage: null,
    });
    useGuratStore.getState().setPwaInstallEvent(null);
    await clearDb();
  });

  afterEach(async () => {
    cleanup();
    await clearDb();
  });

  it('captures beforeinstallprompt and clears state with toast on appinstalled', async () => {
    const { unmount } = render(<App />);
    await waitFor(() => {
      expect(activeMockEngine).not.toBeNull();
    });

    const installEvent = new Event('beforeinstallprompt', { cancelable: true }) as Event &
      BeforeInstallPromptEvent;
    installEvent.prompt = vi.fn(async () => {});
    installEvent.userChoice = Promise.resolve({ outcome: 'accepted' });

    act(() => {
      window.dispatchEvent(installEvent);
    });

    expect(installEvent.defaultPrevented).toBe(true);
    expect(useGuratStore.getState().pwaInstallAvailable).toBe(true);

    act(() => {
      window.dispatchEvent(new Event('appinstalled'));
    });

    expect(useGuratStore.getState().pwaInstallAvailable).toBe(false);
    expect(useGuratStore.getState().toastMessage).toBe('Gurat installed for offline use');

    unmount();
  });

  it('mounts CanvasMeasureHud and handles R rotate, Enter confirm, and Escape cancel shortcuts', async () => {
    render(<App />);
    await waitFor(() => {
      expect(activeMockEngine).not.toBeNull();
    });
    const handle = activeMockEngine!;
    const eng = handle.engine;

    // 1. Activate asset placement mode -> HUD renders, R rotates +45, Enter confirms
    act(() => {
      handle.emitSnapshot({
        assetPlacementState: {
          ...eng.getSnapshot().assetPlacementState,
          active: true,
          definitionId: 'desk-1',
          assetName: 'Studio Desk',
          widthMeters: 1.6,
          depthMeters: 0.8,
          heightMeters: 0.75,
          rotationYRad: 0,
        },
      });
    });

    expect(screen.getByTestId('canvas-measure-hud')).toBeTruthy();
    expect(screen.getByText('Studio Desk')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'r' });
    expect(eng.rotateAssetPlacementByDeg).toHaveBeenCalledWith(45);

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(eng.confirmAssetPlacement).toHaveBeenCalledTimes(1);

    // 2. Activate push/pull mode -> Escape cancels push/pull cleanly
    act(() => {
      handle.emitSnapshot({
        pushPullState: {
          ...eng.getSnapshot().pushPullState,
          active: true,
          volumeId: 'vol-1',
          volumeName: 'North Wall',
          previewHeightMeters: 3.0,
          wallThicknessMeters: 0.15,
        },
      });
    });
    expect(screen.getByTestId('canvas-measure-hud')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(eng.cancelVolumePushPull).toHaveBeenCalledTimes(1);

    // 3. Activate measure calibrate mode -> Apply Scale commits calibration and Escape cancels
    act(() => {
      handle.emitSnapshot({
        measureState: {
          ...eng.getSnapshot().measureState,
          mode: 'calibrate',
          points: [
            [0, 0, 0],
            [4, 0, 0],
          ],
          worldDistance: 4,
          awaitingInput: true,
        },
      });
    });
    expect(screen.getByTestId('canvas-measure-hud')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /apply scale/i }));
    expect(eng.commitCanvasCalibration).toHaveBeenCalledWith(4, 'm');

    // Re-open chain measure mode and verify Escape sets mode to 'none'
    act(() => {
      handle.emitSnapshot({
        measureState: {
          ...eng.getSnapshot().measureState,
          mode: 'chain',
          points: [[0, 0, 0]],
        },
      });
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(eng.setCanvasMeasureMode).toHaveBeenCalledWith('none');
  });
});
