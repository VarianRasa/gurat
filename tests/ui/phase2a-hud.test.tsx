import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import type { CameraBookmark, CanvasPlaneData } from '../../src/engine/core/types';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { CanvasesRail } from '../../src/ui/components/CanvasesRail';
import { BrushSidebar } from '../../src/ui/components/BrushSidebar';
import { SunTrackball } from '../../src/ui/components/SunTrackball';
import { FocalLengthPill } from '../../src/ui/components/FocalLengthPill';
import { BookmarksBar } from '../../src/ui/components/BookmarksBar';
import { TopBar } from '../../src/ui/components/TopBar';
import { StageDrawer } from '../../src/ui/components/StageDrawer';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import { ColorMaterialPopover } from '../../src/ui/components/ColorMaterialPopover';

function makeCanvas(overrides?: Partial<CanvasPlaneData>): CanvasPlaneData {
  return {
    id: 'canvas-1',
    name: 'Canvas 1',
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
        opacity: 0.8,
        isReference: false,
      },
    ],
    activeLayerId: 'layer-1',
    ...overrides,
  };
}

function makeBookmark(id: string, name: string): CameraBookmark {
  return {
    id,
    name,
    camera: {
      target: [0, 0, 0],
      azimuth: 0.5,
      polar: 1.0,
      distance: 10,
      fov: 37.8493,
    },
    thumbnailDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    transitionMs: 1200,
  };
}

function createPhase2MockEngine(initial?: Partial<EngineSnapshot>) {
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
    setTool: vi.fn((activeTool: EngineSnapshot['activeTool']) => emitSnapshot({ activeTool })),
    setShapeKind: vi.fn((shapeKind: EngineSnapshot['shapeKind']) => emitSnapshot({ shapeKind })),
    setMirror: vi.fn((patch: Partial<EngineSnapshot['mirror']>) =>
      emitSnapshot({ mirror: { ...snapshot.mirror, ...patch } }),
    ),
    setMaterialConfig: vi.fn((patch: Partial<EngineSnapshot['material']>) =>
      emitSnapshot({
        material: { ...snapshot.material, ...patch },
        ...(patch.opacity !== undefined ? { brushOpacity: patch.opacity } : {}),
      }),
    ),
    restyleSelected: vi.fn(),
    updateEnvironment: vi.fn((patch: Partial<EngineSnapshot['environment']>) =>
      emitSnapshot({ environment: { ...snapshot.environment, ...patch } }),
    ),
    applyEnvironmentPreset: vi.fn(),
    setNavigationMode: vi.fn((navigationMode: EngineSnapshot['navigationMode']) =>
      emitSnapshot({ navigationMode }),
    ),
    setGroupOpacity: vi.fn((id: string, opacity: number) =>
      emitSnapshot({
        groups: snapshot.groups.map((g) => (g.id === id ? { ...g, opacity } : g)),
      }),
    ),
    toggleGroupReference: vi.fn((id: string) =>
      emitSnapshot({
        groups: snapshot.groups.map((g) =>
          g.id === id ? { ...g, isReference: !g.isReference } : g,
        ),
      }),
    ),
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
    setContextFade: vi.fn((contextFadeEnabled: boolean) =>
      emitSnapshot({
        contextFadeEnabled,
        environment: { ...snapshot.environment, contextFadeEnabled },
      }),
    ),
    setFocalLengthMm: vi.fn((focalLengthMm: number) => emitSnapshot({ focalLengthMm })),
    createCanvasPlane: vi.fn(),
    createPortalFrame: vi.fn(),
    setActiveCanvas: vi.fn((activeCanvasId: string | null) => emitSnapshot({ activeCanvasId })),
    selectCanvasForTransform: vi.fn((selectedCanvasId: string | null) =>
      emitSnapshot({ selectedCanvasId }),
    ),
    setCanvasVisible: vi.fn(),
    setCanvasLocked: vi.fn(),
    setCanvasClipToBounds: vi.fn(),
    renameCanvas: vi.fn(),
    deleteCanvas: vi.fn(),
    addCanvasLayer: vi.fn(),
    setActiveCanvasLayer: vi.fn(),
    renameCanvasLayer: vi.fn(),
    setCanvasLayerVisible: vi.fn(),
    setCanvasLayerLocked: vi.fn(),
    setCanvasLayerOpacity: vi.fn(),
    toggleCanvasLayerReference: vi.fn(),
    reorderCanvasLayer: vi.fn(),
    deleteCanvasLayer: vi.fn(),
    captureBookmark: vi.fn(),
    flyToBookmark: vi.fn(),
    playBookmarks: vi.fn(() => emitSnapshot({ isPlayingBookmarks: true })),
    pauseBookmarks: vi.fn(() => emitSnapshot({ isPlayingBookmarks: false })),
    stopBookmarks: vi.fn(() => emitSnapshot({ isPlayingBookmarks: false })),
    stepBookmark: vi.fn(),
    setBookmarkSpeed: vi.fn((bookmarkSpeed: EngineSnapshot['bookmarkSpeed']) =>
      emitSnapshot({ bookmarkSpeed }),
    ),
    updateBookmarkToCurrentView: vi.fn(),
    deleteBookmark: vi.fn(),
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
    setTouchOrbitMode: vi.fn(),
    setTransformMode: vi.fn(),
    setShowGizmo: vi.fn(),
    beginJoystickTransform: vi.fn(),
    applyJoystickTransform: vi.fn(),
    endJoystickTransform: vi.fn(),
    copySelected: vi.fn(),
    pasteClipboard: vi.fn(),
    duplicateSelected: vi.fn(),
    deleteSelected: vi.fn(),
    clearSelection: vi.fn(() =>
      emitSnapshot({
        selectedStrokeIds: [],
        selectedGuideId: null,
        selectedCanvasId: null,
        selectedFillIds: [],
      }),
    ),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot };
}

describe('Phase 2A Studio HUD components', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      stageTab: 'groups',
      theme: 'light',
      canvasesRailOpen: false,
      bookmarksOpen: false,
      layersCanvasId: null,
    });
    document.documentElement.dataset.theme = 'light';
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
  });

  it('CanvasesRail starts collapsed behind BrushSidebar Canvases button, opens + Portal Frame, and opens nested Layers strip with Ref toggle', () => {
    const canvas = makeCanvas();
    const { engine } = createPhase2MockEngine({ canvases: [canvas] });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <CanvasesRail />
      </>,
    );

    // Collapsed by default behind compact Canvases button on BrushSidebar
    const toggleBtn = screen.getByRole('button', { name: /canvases/i });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /portal frame/i })).toBeNull();

    // Open rail
    fireEvent.click(toggleBtn);
    const portalBtn = screen.getByRole('button', { name: /portal frame/i });
    fireEvent.click(portalBtn);
    expect(engine.createPortalFrame).toHaveBeenCalledTimes(1);

    // Select canvas card -> opens nested Layers strip (hides rail on <sm with Back button)
    fireEvent.click(screen.getByRole('button', { name: /canvas 1/i }));
    expect(engine.setActiveCanvas).toHaveBeenCalledWith('canvas-1');

    const railCard = screen.getByLabelText(/canvases rail/i).firstElementChild;
    expect(railCard?.className).toContain('hidden sm:flex');
    const backBtn = screen.getByRole('button', { name: /back to canvases/i });
    expect(backBtn.className).toContain('h-10');
    expect(backBtn.className).toContain('sm:hidden');

    // Nested Layers popover shows Ref toggle, Clip to Bounds, Transform, Delete, Opacity
    expect(screen.getByRole('button', { name: /clip to bounds/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /transform canvas/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /delete canvas/i })).toBeTruthy();

    const refBtn = screen.getByRole('button', { name: /ref layer 1/i });
    fireEvent.click(refBtn);
    expect(engine.toggleCanvasLayerReference).toHaveBeenCalledWith('canvas-1', 'layer-1');

    const opacitySlider = screen.getByLabelText(/opacity for layer 1/i);
    fireEvent.change(opacitySlider, { target: { value: '0.7' } });
    fireEvent.change(opacitySlider, { target: { value: '0.45' } });
    expect(engine.setCanvasLayerOpacity).toHaveBeenCalledTimes(0);

    fireEvent.pointerUp(opacitySlider);
    fireEvent.blur(opacitySlider);
    expect(engine.setCanvasLayerOpacity).toHaveBeenCalledTimes(1);
    expect(engine.setCanvasLayerOpacity).toHaveBeenCalledWith('canvas-1', 'layer-1', 0.45);
  });

  it('CanvasesRail New Canvas menu creates View, Parallel, and Wall planes, closes on canvas card click, and auto-dismisses on strokeStart', () => {
    const canvas = makeCanvas();
    const { engine, events } = createPhase2MockEngine({ canvases: [canvas] });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <CanvasesRail />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: /canvases/i }));
    fireEvent.click(screen.getByRole('button', { name: /new canvas/i }));

    expect(useGuratStore.getState().openPopover).toBe('new-canvas');
    fireEvent.click(screen.getByRole('menuitem', { name: /wall 90/i }));
    expect(engine.createCanvasPlane).toHaveBeenCalledWith('wall-x');
    expect(useGuratStore.getState().openPopover).toBe('none');

    // Reopen and confirm selecting a canvas card closes the popover
    fireEvent.click(screen.getByRole('button', { name: /new canvas/i }));
    expect(useGuratStore.getState().openPopover).toBe('new-canvas');
    fireEvent.click(screen.getByRole('button', { name: /canvas 1/i }));
    expect(useGuratStore.getState().openPopover).toBe('none');

    // Reopen and confirm strokeStart dismisses popover
    fireEvent.click(screen.getByRole('button', { name: /new canvas/i }));
    expect(useGuratStore.getState().openPopover).toBe('new-canvas');
    act(() => {
      events.emit('strokeStart', undefined);
    });
    expect(useGuratStore.getState().openPopover).toBe('none');
  });

  it('SunTrackball displays az° / el° readout, switches to Moon, and handles pointer drag', () => {
    const onChangeLight = vi.fn();
    const onChangeSunMode = vi.fn();

    render(
      <SunTrackball
        azimuthRad={Math.PI / 4}
        elevationRad={Math.PI / 3}
        sunMode="sun"
        onChangeLight={onChangeLight}
        onChangeSunMode={onChangeSunMode}
      />,
    );

    expect(screen.getByText('45° / 60°')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^moon$/i }));
    expect(onChangeSunMode).toHaveBeenCalledWith('moon');

    const pad = screen.getByLabelText(/sun trackball/i);
    fireEvent.pointerDown(pad, { pointerId: 2, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(pad, { pointerId: 2, clientX: 70, clientY: 35 });
    fireEvent.pointerUp(pad, { pointerId: 2, clientX: 70, clientY: 35 });
    expect(onChangeLight).toHaveBeenCalled();
  });

  it('StageDrawer integrates SunTrackball, Group Opacity/Ref, Rendering toggles, and Resources/Back tabs', () => {
    const { engine } = createPhase2MockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    useGuratStore.getState().setStageOpen(true);

    render(<StageDrawer />);

    // All 3 Feather Stage tabs unlocked
    expect(screen.getByRole('tab', { name: /^groups$/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^resources$/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^back$/i })).toBeTruthy();

    // Groups tab: Opacity slider commits ONCE on release + Ref toggle on active group
    const groupOpacity = screen.getByLabelText(/opacity for group 1/i);
    fireEvent.change(groupOpacity, { target: { value: '0.75' } });
    fireEvent.change(groupOpacity, { target: { value: '0.5' } });
    expect(engine.setGroupOpacity).toHaveBeenCalledTimes(0);

    fireEvent.pointerUp(groupOpacity);
    fireEvent.blur(groupOpacity);
    expect(engine.setGroupOpacity).toHaveBeenCalledTimes(1);
    expect(engine.setGroupOpacity).toHaveBeenCalledWith('group-1', 0.5);

    fireEvent.click(screen.getByRole('button', { name: /options for group 1/i }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /ref group 1/i }));
    expect(engine.toggleGroupReference).toHaveBeenCalledWith('group-1');

    // Back (Environment & Lighting) tab: SunTrackball + rendering toggles
    fireEvent.click(screen.getByRole('tab', { name: /^back$/i }));
    expect(screen.getByText('45° / 60°')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^moon$/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ sunMode: 'moon' });

    fireEvent.click(screen.getByRole('button', { name: /toon shading/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ toonShading: true });

    fireEvent.click(screen.getByRole('button', { name: /selective bloom/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ bloomEnabled: true });

    fireEvent.click(screen.getByRole('button', { name: /paper grain/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ paperGrainEnabled: true });
  });

  it('FocalLengthPill displays 35mm, selects 85mm preset, and supports horizontal drag scrub', () => {
    const { engine } = createPhase2MockEngine({ focalLengthMm: 35 });
    detach = useGuratStore.getState().attachEngine(engine);

    render(<FocalLengthPill />);

    const pill = screen.getByRole('button', { name: /focal length 35mm/i });
    expect(pill.textContent).toContain('35mm');

    // Click opens presets popover
    fireEvent.click(pill);
    expect(useGuratStore.getState().openPopover).toBe('lens');
    fireEvent.click(screen.getByRole('menuitem', { name: '85mm' }));
    expect(engine.setFocalLengthMm).toHaveBeenCalledWith(85);
    expect(useGuratStore.getState().openPopover).toBe('none');

    // Drag scrub calls setFocalLengthMm without opening popover
    const updatedPill = screen.getByRole('button', { name: /focal length 85mm/i });
    fireEvent.pointerDown(updatedPill, { pointerId: 3, clientX: 100, clientY: 20 });
    fireEvent.pointerMove(updatedPill, { pointerId: 3, clientX: 125, clientY: 20 });
    fireEvent.pointerUp(updatedPill, { pointerId: 3, clientX: 125, clientY: 20 });
    expect(engine.setFocalLengthMm).toHaveBeenLastCalledWith(expect.any(Number));
    expect((engine.setFocalLengthMm as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]).toBeGreaterThan(85);
  });

  it('BookmarksBar starts collapsed when empty, expands when opened or populated, and dispatches all playback & CRUD calls', () => {
    const bm1 = makeBookmark('bm-1', 'Shot 1');
    const bm2 = makeBookmark('bm-2', 'Shot 2');
    const { engine, emitSnapshot } = createPhase2MockEngine({ bookmarks: [] });
    detach = useGuratStore.getState().attachEngine(engine);

    render(<BookmarksBar />);

    // Collapsed behind Bookmarks chip when empty
    const chip = screen.getByRole('button', { name: /bookmarks/i });
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /capture view/i })).toBeNull();

    // Open bar and capture a view
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole('button', { name: /capture view/i }));
    expect(engine.captureBookmark).toHaveBeenCalledTimes(1);

    // Populate bookmarks
    act(() => {
      emitSnapshot({ bookmarks: [bm1, bm2], activeBookmarkIndex: 0 });
    });

    expect(screen.getByText('1/2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /play bookmarks/i }));
    expect(engine.playBookmarks).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    expect(engine.setBookmarkSpeed).toHaveBeenCalledWith(2);

    fireEvent.click(screen.getByRole('button', { name: /fly to shot 2/i }));
    expect(engine.flyToBookmark).toHaveBeenCalledWith('bm-2');

    fireEvent.click(screen.getByRole('button', { name: /next bookmark/i }));
    expect(engine.stepBookmark).toHaveBeenCalledWith('next');

    fireEvent.click(screen.getByRole('button', { name: /previous bookmark/i }));
    expect(engine.stepBookmark).toHaveBeenCalledWith('prev');

    fireEvent.click(screen.getByRole('button', { name: /update shot 1/i }));
    expect(engine.updateBookmarkToCurrentView).toHaveBeenCalledWith('bm-1');

    fireEvent.click(screen.getByRole('button', { name: /delete shot 2/i }));
    expect(engine.deleteBookmark).toHaveBeenCalledWith('bm-2');
  });

  it('TopBar wires Fill tool and More menu hosts Context Fade, Focal Length, and Clipboard Duplicate for fill-only selection', () => {
    const { engine } = createPhase2MockEngine({
      focalLengthMm: 35,
      contextFadeEnabled: false,
      selectedStrokeIds: [],
      selectedFillIds: ['fill-1'],
      selectedGuideId: null,
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <TopBar
        onOpenGallery={vi.fn()}
        onOpenExport={vi.fn()}
        onQuickSave={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^fill$/i }));
    expect(engine.setTool).toHaveBeenCalledWith('fill');

    // Open More overflow menu
    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    fireEvent.click(screen.getByRole('button', { name: /context fade/i }));
    expect(engine.setContextFade).toHaveBeenCalledWith(true);

    expect(screen.getByRole('slider', { name: /focal length slider/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '85' }));
    expect(engine.setFocalLengthMm).toHaveBeenCalledWith(85);

    const duplicateItem = screen.getByRole('button', { name: /^dup$/i });
    expect((duplicateItem as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(duplicateItem);
    expect(engine.duplicateSelected).toHaveBeenCalledTimes(1);
  });

  it('CanvasesRail exposes New Canvas & Portal Frame and BottomContextDock activates Transform Joystick for canvas or fill selection', () => {
    const { engine, emitSnapshot } = createPhase2MockEngine({
      selectedStrokeIds: [],
      selectedGuideId: null,
      selectedCanvasId: null,
      selectedFillIds: [],
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <CanvasesRail />
        <BottomContextDock />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^canvases$/i }));
    fireEvent.click(screen.getByRole('button', { name: /new canvas/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /view plane/i }));
    expect(engine.createCanvasPlane).toHaveBeenCalledWith('view');

    fireEvent.click(screen.getByRole('button', { name: /portal frame/i }));
    expect(engine.createPortalFrame).toHaveBeenCalledTimes(1);

    act(() => {
      emitSnapshot({ selectedCanvasId: 'canvas-1' });
    });
    expect(screen.getByLabelText(/transform joystick/i)).toBeTruthy();

    act(() => {
      emitSnapshot({ selectedCanvasId: null, selectedFillIds: ['fill-1'] });
    });
    expect(screen.getByLabelText(/transform joystick/i)).toBeTruthy();
  });

  it('anchors CanvasesRail & StageDrawer to --gurat-topbar-h and contains/hides BookmarksBar responsibly', () => {
    const { engine, emitSnapshot } = createPhase2MockEngine({
      bookmarks: [makeBookmark('bm-1', 'Shot 1')],
      activeBookmarkIndex: 0,
    });
    detach = useGuratStore.getState().attachEngine(engine);
    useGuratStore.getState().setStageOpen(true);

    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.tagName === 'HEADER') {
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 375,
          bottom: 112,
          width: 375,
          height: 112,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return origGetRect.call(this);
    });

    try {
      render(
        <>
          <TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />
          <BrushSidebar />
          <CanvasesRail />
          <StageDrawer />
          <BookmarksBar />
          <BottomContextDock />
        </>,
      );

      expect(document.documentElement.style.getPropertyValue('--gurat-topbar-h')).toBe('112px');

      const stagePanel = screen.getByLabelText(/stage panel/i);
      expect(stagePanel.className).toContain('top-[calc(var(--gurat-topbar-h,68px)+8px)]');

      const bookmarksSection = screen.getByLabelText(/camera bookmarks/i);
      expect(bookmarksSection.className).toContain('hidden sm:flex');
      expect(bookmarksSection.className).toContain('bottom-4');
      expect(bookmarksSection.firstElementChild?.className).toContain('overflow-x-auto');

      // Transform mode hides BookmarksBar on <md so it never collides with wrapped Transform dock
      act(() => {
        emitSnapshot({ selectedCanvasId: 'canvas-1' });
      });
      expect(bookmarksSection.className).toContain('hidden md:flex');

      // Expand CanvasesRail from BrushSidebar and verify top anchor to --gurat-topbar-h
      fireEvent.click(screen.getByRole('button', { name: /canvases/i }));
      const canvasesRail = screen.getByLabelText(/canvases rail/i);
      expect(canvasesRail.className).toContain('top-[calc(var(--gurat-topbar-h,68px)+8px)]');
      expect(canvasesRail.className).toContain(
        'max-h-[calc(100vh-var(--gurat-topbar-h,68px)-32px)]',
      );
    } finally {
      vi.restoreAllMocks();
      document.documentElement.style.removeProperty('--gurat-topbar-h');
    }
  });

  it('ColorMaterialPopover includes Cloud White / Match BG matte swatch dynamically bound to backgroundColor', () => {
    const { engine } = createPhase2MockEngine();
    engine.updateEnvironment({ backgroundColor: '#1e2430' });
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('color');
    });
    render(<ColorMaterialPopover />);

    fireEvent.click(screen.getByRole('button', { name: /match bg|cloud white/i }));
    expect(engine.setMaterialConfig).toHaveBeenCalledWith({
      color: '#1e2430',
      opacity: 1,
    });
  });

  it('ColorMaterialPopover restyles selected fills when no strokes are selected', () => {
    const { engine } = createPhase2MockEngine({
      selectedStrokeIds: [],
      selectedFillIds: ['fill-1'],
    });
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('color');
    });
    render(<ColorMaterialPopover />);

    expect(screen.getByText(/updating 1 selected/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /color #2563eb/i }));
    expect(engine.restyleSelected).toHaveBeenCalledWith({
      materialPatch: { color: '#2563eb' },
    });

    fireEvent.click(screen.getByRole('button', { name: /^glow$/i }));
    expect(engine.restyleSelected).toHaveBeenCalledWith({
      materialPatch: { mode: 'glow' },
    });

    fireEvent.click(screen.getByRole('button', { name: /^dot$/i }));
    expect(engine.restyleSelected).toHaveBeenCalledWith({
      materialPatch: { pattern: 'dot' },
    });

    const intensitySlider = screen.getByLabelText(/intensity/i);
    fireEvent.change(intensitySlider, { target: { value: '0.75' } });
    fireEvent.pointerUp(intensitySlider);
    expect(engine.restyleSelected).toHaveBeenCalledWith({
      materialPatch: { patternIntensity: 0.75 },
    });
  });
});
