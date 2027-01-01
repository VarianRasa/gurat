// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import type { CanvasPlaneData } from '../../src/engine/core/types';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { CanvasesRail } from '../../src/ui/components/CanvasesRail';
import { ExportModal } from '../../src/ui/components/ExportModal';
import { TopBar } from '../../src/ui/components/TopBar';

function makeCanvas(overrides?: Partial<CanvasPlaneData>): CanvasPlaneData {
  return {
    id: 'canvas-1',
    name: 'Sketch Plane',
    visible: true,
    locked: false,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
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
      {
        id: 'layer-2',
        name: 'Layer 2',
        visible: true,
        locked: false,
        opacity: 0.85,
        isReference: false,
        blendMode: 'multiply',
        clipToBelow: true,
      },
    ],
    layerGroups: [],
    activeLayerId: 'layer-1',
    ...overrides,
  };
}

function createWave2BMockEngine(initial?: Partial<EngineSnapshot>) {
  const events = new EventBus<GuratEngineEvents>();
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
    setActiveCanvas: vi.fn((activeCanvasId: string | null) => emitSnapshot({ activeCanvasId })),
    setActiveCanvasLayer: vi.fn((canvasId: string, layerId: string) =>
      emitSnapshot({
        canvases: snapshot.canvases.map((c) =>
          c.id === canvasId ? { ...c, activeLayerId: layerId } : c,
        ),
      }),
    ),
    createCanvasPlane: vi.fn(),
    createPortalFrame: vi.fn(),
    setCanvasVisible: vi.fn(),
    setCanvasLocked: vi.fn(),
    setCanvasClipToBounds: vi.fn(),
    selectCanvasForTransform: vi.fn(),
    deleteCanvas: vi.fn(),
    addCanvasLayer: vi.fn(),
    setCanvasLayerVisible: vi.fn(),
    setCanvasLayerLocked: vi.fn(),
    setCanvasLayerOpacity: vi.fn(),
    toggleCanvasLayerReference: vi.fn(),
    setCanvasLayerBlendMode: vi.fn(),
    setCanvasLayerAlphaLock: vi.fn(),
    setCanvasLayerClipToBelow: vi.fn(),
    setCanvasLayerMaskEnabled: vi.fn(),
    setCanvasLayerMaskPaintMode: vi.fn(),
    duplicateCanvasLayerWithArtwork: vi.fn(),
    toggleABLayerPair: vi.fn(),
    reorderCanvasLayer: vi.fn(),
    deleteCanvasLayer: vi.fn(),
    createCanvasLayerGroup: vi.fn((canvasId: string, name?: string) => {
      const nextGroup = {
        id: 'lgroup-1',
        name: name ?? 'Group 1',
        visible: true,
        collapsed: false,
        opacity: 1,
      };
      emitSnapshot({
        canvases: snapshot.canvases.map((c) =>
          c.id === canvasId
            ? { ...c, layerGroups: [...(c.layerGroups ?? []), nextGroup] }
            : c,
        ),
      });
      return nextGroup;
    }),
    setCanvasLayerGroupCollapsed: vi.fn((canvasId: string, groupId: string, collapsed: boolean) =>
      emitSnapshot({
        canvases: snapshot.canvases.map((c) =>
          c.id === canvasId
            ? {
                ...c,
                layerGroups: (c.layerGroups ?? []).map((g) =>
                  g.id === groupId ? { ...g, collapsed } : g,
                ),
              }
            : c,
        ),
      }),
    ),
    setCanvasLayerGroupVisible: vi.fn((canvasId: string, groupId: string, visible: boolean) =>
      emitSnapshot({
        canvases: snapshot.canvases.map((c) =>
          c.id === canvasId
            ? {
                ...c,
                layerGroups: (c.layerGroups ?? []).map((g) =>
                  g.id === groupId ? { ...g, visible } : g,
                ),
              }
            : c,
        ),
      }),
    ),
    assignCanvasLayerToGroup: vi.fn(
      (canvasId: string, layerId: string, groupId: string | null) =>
        emitSnapshot({
          canvases: snapshot.canvases.map((c) =>
            c.id === canvasId
              ? {
                  ...c,
                  layers: c.layers.map((l) =>
                    l.id === layerId ? { ...l, groupId } : l,
                  ),
                }
              : c,
          ),
        }),
    ),
    deleteCanvasLayerGroup: vi.fn((canvasId: string, groupId: string) =>
      emitSnapshot({
        canvases: snapshot.canvases.map((c) =>
          c.id === canvasId
            ? {
                ...c,
                layerGroups: (c.layerGroups ?? []).filter((g) => g.id !== groupId),
                layers: c.layers.map((l) =>
                  l.groupId === groupId ? { ...l, groupId: null } : l,
                ),
              }
            : c,
        ),
      }),
    ),
    setCanvasMeasureMode: vi.fn(),
    setTool: vi.fn(),
    setFocalLengthMm: vi.fn(),
    setMirror: vi.fn(),
    setRadialSymmetry: vi.fn(),
    setSnapToEndpoint: vi.fn(),
    setContextFade: vi.fn(),
    setTouchOrbitMode: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot };
}

describe('Wave 2B CanvasesRail compact layout, folders, draggable rail, ExportModal & TopBar', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      stageTab: 'groups',
      theme: 'light',
      handedness: 'right',
      canvasesRailOpen: false,
      bookmarksOpen: false,
      layersCanvasId: null,
      pwaInstallAvailable: false,
    });
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
  });

  it('supports dragging CanvasesRail via Move Canvases drawer handle and resetting position', () => {
    const canvas = makeCanvas();
    const { engine } = createWave2BMockEngine({
      canvases: [canvas],
      activeCanvasId: canvas.id,
    });
    detach = useGuratStore.getState().attachEngine(engine);
    useGuratStore.setState({ canvasesRailOpen: true, layersCanvasId: canvas.id });

    render(<CanvasesRail />);

    const aside = screen.getByLabelText('Canvases rail');
    const dragHandle = screen.getByRole('button', { name: 'Move Canvases drawer' });
    expect(screen.queryByRole('button', { name: 'Reset Canvases position' })).toBeNull();

    fireEvent.pointerDown(dragHandle, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(dragHandle, { pointerId: 1, clientX: 164, clientY: 148 });
    fireEvent.pointerUp(dragHandle, { pointerId: 1, clientX: 164, clientY: 148 });

    expect(aside.style.transform).toMatch(/translate3d\(64px,\s*48px,\s*0(px)?\)/);

    const resetBtn = screen.getByRole('button', { name: 'Reset Canvases position' });
    fireEvent.click(resetBtn);
    expect(aside.style.transform).toBe('');
    expect(screen.queryByRole('button', { name: 'Reset Canvases position' })).toBeNull();
  });

  it('manages Layer Folders (add, assign, collapse, hide, delete preserving layers) and layer overflow menu with Escape dismissal', () => {
    const canvas = makeCanvas();
    const { engine } = createWave2BMockEngine({
      canvases: [canvas],
      activeCanvasId: canvas.id,
    });
    detach = useGuratStore.getState().attachEngine(engine);
    useGuratStore.setState({ canvasesRailOpen: true, layersCanvasId: canvas.id });

    render(<CanvasesRail />);

    // Inactive layer stays compact (no inline opacity slider for Layer 2; Layer 1 active has it)
    expect(screen.getByLabelText('Opacity for Layer 1')).toBeTruthy();
    expect(screen.queryByLabelText('Opacity for Layer 2')).toBeNull();

    // Add a Layer Folder
    fireEvent.click(screen.getByRole('button', { name: 'Add layer group' }));
    expect(engine.createCanvasLayerGroup).toHaveBeenCalledWith('canvas-1');
    expect(screen.getByText('Group 1')).toBeTruthy();

    // Open Layer 1 overflow menu and verify Escape closes it cleanly
    const layer1Trigger = screen.getByRole('button', { name: 'Options for Layer 1' });
    fireEvent.click(layer1Trigger);
    const layerMenu = screen.getByRole('menu', { name: 'Actions for Layer 1' });
    expect(layerMenu.style.position).toBe('fixed');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Actions for Layer 1' })).toBeNull();

    // Reopen menu and assign Layer 1 to Group 1
    fireEvent.click(layer1Trigger);
    const folderSelect = within(
      screen.getByRole('menu', { name: 'Actions for Layer 1' }),
    ).getByLabelText('Assign Layer 1 to folder');
    fireEvent.change(folderSelect, { target: { value: 'lgroup-1' } });
    expect(engine.assignCanvasLayerToGroup).toHaveBeenCalledWith(
      'canvas-1',
      'layer-1',
      'lgroup-1',
    );
    expect(screen.getByText('(1)')).toBeTruthy();

    // Hide folder
    fireEvent.click(screen.getByRole('button', { name: 'Hide Group 1' }));
    expect(engine.setCanvasLayerGroupVisible).toHaveBeenCalledWith(
      'canvas-1',
      'lgroup-1',
      false,
    );

    // Collapse folder hides member Layer 1 from the tree
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Group 1' }));
    expect(engine.setCanvasLayerGroupCollapsed).toHaveBeenCalledWith(
      'canvas-1',
      'lgroup-1',
      true,
    );
    expect(screen.queryByRole('button', { name: 'Options for Layer 1' })).toBeNull();

    // Delete folder preserves member Layer 1 back in unassigned list
    fireEvent.click(screen.getByRole('button', { name: 'Delete folder Group 1' }));
    expect(engine.deleteCanvasLayerGroup).toHaveBeenCalledWith('canvas-1', 'lgroup-1');
    expect(screen.getByRole('button', { name: 'Options for Layer 1' })).toBeTruthy();
  });

  it('wires ExportModal MP4/WebM format selector, PNG Sequence, and Storyboard PDF actions', () => {
    const onExportVideo = vi.fn();
    const onExportPngSequence = vi.fn();
    const onExportStoryboardPdf = vi.fn();

    render(
      <ExportModal
        open
        projectName="Storyboard Scene"
        bookmarkCount={3}
        strokeCount={5}
        populatedFrameCount={4}
        storyboardShotCount={3}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onSaveGurat={vi.fn()}
        onExportVideo={onExportVideo}
        onExportPngSequence={onExportPngSequence}
        onExportStoryboardPdf={onExportStoryboardPdf}
      />,
    );

    // Select MP4 (Safari/iOS) format and export turntable
    fireEvent.click(screen.getByRole('button', { name: 'MP4 (Safari/iOS)' }));
    fireEvent.click(screen.getByRole('button', { name: /360° turntable/i }));
    expect(onExportVideo).toHaveBeenLastCalledWith({
      mode: 'turntable',
      durationSec: 5,
      preferredFormat: 'mp4',
    });

    // Switch to WebM and export flythrough
    fireEvent.click(screen.getByRole('button', { name: 'WebM' }));
    fireEvent.click(screen.getByRole('button', { name: /bookmark flythrough/i }));
    expect(onExportVideo).toHaveBeenLastCalledWith({
      mode: 'sequence',
      durationSec: 5,
      preferredFormat: 'webm',
    });

    // Animation Frames & Storyboard buttons
    fireEvent.click(screen.getByRole('button', { name: /png sequence/i }));
    expect(onExportPngSequence).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /storyboard pdf/i }));
    expect(onExportStoryboardPdf).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/3 shots/i)).toBeTruthy();
  });

  it('wires TopBar Interactive Measure (2-Point) and conditional Install App (Offline PWA) inside More menu', () => {
    const { engine } = createWave2BMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    const triggerSpy = vi.fn(async () => true);
    useGuratStore.setState({
      pwaInstallAvailable: false,
      triggerPwaInstall: triggerSpy,
    });

    render(
      <TopBar
        onOpenGallery={vi.fn()}
        onOpenExport={vi.fn()}
        onQuickSave={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.queryByRole('button', { name: 'Install App (Offline PWA)' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Interactive Measure (2-Point)' }));
    expect(engine.setCanvasMeasureMode).toHaveBeenCalledWith('calibrate');
    expect(useGuratStore.getState().openPopover).toBe('none');

    // Enable PWA install availability and verify button appears and triggers install
    act(() => {
      useGuratStore.setState({ pwaInstallAvailable: true });
    });
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Install App (Offline PWA)' }));
    expect(triggerSpy).toHaveBeenCalledTimes(1);
    expect(useGuratStore.getState().openPopover).toBe('none');
  });
});
